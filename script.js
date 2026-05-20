const EXTS = ['jpg','jpeg','png','gif','webp','bmp','svg','avif','heic','tiff'];
let allImages = [];   // {file, url, name, ext, size, cat, path, isFavorite}
let filtered  = [];
let lbIndex   = 0;
let activeCat = 'all';

// Favorites — IndexedDB
const favoritesSet = new Set();
let favDB = null;

function initDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('FolioDB', 1);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('favorites')) {
        db.createObjectStore('favorites', { keyPath: 'path' });
      }
    };
    req.onsuccess = e => { favDB = e.target.result; resolve(); };
    req.onerror = e => { console.warn('IndexedDB error', e); resolve(); };
  });
}

function loadFavorites() {
  return new Promise(resolve => {
    if (!favDB) { resolve(); return; }
    const tx = favDB.transaction('favorites', 'readonly');
    const store = tx.objectStore('favorites');
    const req = store.getAll();
    req.onsuccess = () => {
      favoritesSet.clear();
      req.result.forEach(r => favoritesSet.add(r.path));
      resolve();
    };
    req.onerror = () => resolve();
  });
}

function saveFavorite(path) {
  if (!favDB) return;
  const tx = favDB.transaction('favorites', 'readwrite');
  tx.objectStore('favorites').put({ path });
}

function removeFavorite(path) {
  if (!favDB) return;
  const tx = favDB.transaction('favorites', 'readwrite');
  tx.objectStore('favorites').delete(path);
}

function getImagePath(file) {
  if (file.webkitRelativePath) return file.webkitRelativePath;
  return file.name + '::' + file.size;
}

// Init DB on load
initDB().then(() => loadFavorites());

// Theme management
function toggleTheme() {
  const isDark = document.body.getAttribute('data-theme') === 'dark';
  setTheme(!isDark);
}
function setTheme(isDark) {
  if (isDark) {
    document.body.setAttribute('data-theme', 'dark');
    document.getElementById('theme-icon').textContent = '☀️';
    localStorage.setItem('theme', 'dark');
  } else {
    document.body.removeAttribute('data-theme');
    document.getElementById('theme-icon').textContent = '🌙';
    localStorage.setItem('theme', 'light');
  }
}
(function initTheme() {
  const saved = localStorage.getItem('theme');
  if (saved === 'dark' || (!saved && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
    setTheme(true);
  }
})();

function pickFolder() {
  document.getElementById('folder-input').click();
}

function humanSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024*1024) return (bytes/1024).toFixed(1) + ' KB';
  return (bytes/(1024*1024)).toFixed(1) + ' MB';
}

function ext(file) {
  return file.name.split('.').pop().toLowerCase();
}

function loadFolder(files) {
  // Revoke old URLs
  allImages.forEach(i => URL.revokeObjectURL(i.url));
  allImages = [];
  peopleList = [];
  const pBar = document.getElementById('people-bar');
  if (pBar) pBar.style.display = 'none';

  const imgs = Array.from(files).filter(f => EXTS.includes(ext(f)));
  if (!imgs.length) { alert('No supported image files found in that folder.'); return; }

  // Build image objects
  const cats = new Set();
  imgs.forEach(f => {
    const e = ext(f);
    // Use subfolder name as category if available
    const parts = f.webkitRelativePath ? f.webkitRelativePath.split('/') : [];
    const cat = parts.length >= 3 ? parts[parts.length - 2] : e.toUpperCase();
    cats.add(cat);
    const path = getImagePath(f);
    allImages.push({ file: f, url: URL.createObjectURL(f), name: f.name.replace(/\.[^.]+$/,''), ext: e, size: f.size, cat, path, isFavorite: favoritesSet.has(path) });
  });

  buildFilters(cats);
  activeCat = 'all';
  applyFilter();
  showUI();
}

function buildFilters(cats) {
  const toolbar = document.getElementById('toolbar');
  // Remove old category buttons (keep All + badge + select)
  toolbar.querySelectorAll('.filter-btn:not(:first-child)').forEach(b => b.remove());
  const allBtn = toolbar.querySelector('.filter-btn');
  allBtn.className = 'filter-btn active';
  allBtn.onclick = () => filterCat('all', allBtn);

  const badge = document.getElementById('count-badge');

  // Favorites filter button
  const favBtn = document.createElement('button');
  favBtn.className = 'filter-btn fav-filter';
  favBtn.innerHTML = '♥ Favorites';
  favBtn.onclick = () => filterCat('favorites', favBtn);
  toolbar.insertBefore(favBtn, badge);

  [...cats].slice(0,10).forEach(cat => {
    const btn = document.createElement('button');
    btn.className = 'filter-btn';
    btn.textContent = cat;
    btn.onclick = () => filterCat(cat, btn);
    toolbar.insertBefore(btn, badge);
  });
}

function filterCat(cat, btn) {
  activeCat = cat;
  document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  applyFilter();
}

function applySort() { applyFilter(); }

function applyFilter() {
  const query = document.getElementById('search-input').value.toLowerCase();
  if (activeCat === 'all') {
    filtered = [...allImages];
  } else if (activeCat === 'favorites') {
    filtered = allImages.filter(i => i.isFavorite);
  } else if (activeCat.startsWith('ai-tag:')) {
    const tag = activeCat.slice(7);
    filtered = allImages.filter(i => i.aiTags && i.aiTags.includes(tag));
  } else if (activeCat.startsWith('person:')) {
    const personId = activeCat.slice(7);
    filtered = allImages.filter(i => i.faces && i.faces.some(f => f.personId === personId));
  } else {
    filtered = allImages.filter(i => i.cat === activeCat);
  }
  
  if (query) {
    filtered = filtered.filter(i => {
      if (i.name.toLowerCase().includes(query) || i.ext.toLowerCase().includes(query)) return true;
      // Search AI tags
      if (i.aiTags && i.aiTags.some(t => t.toLowerCase().includes(query))) return true;
      // Search face recognition names
      if (i.faces && i.faces.some(f => {
        const p = peopleList.find(pl => pl.id === f.personId);
        return p && p.name.toLowerCase().includes(query);
      })) return true;
      return false;
    });
  }

  const sort = document.getElementById('sort-select').value;
  if (sort === 'name-asc')  filtered.sort((a,b) => a.name.localeCompare(b.name));
  if (sort === 'name-desc') filtered.sort((a,b) => b.name.localeCompare(a.name));
  if (sort === 'size-desc') filtered.sort((a,b) => b.size - a.size);
  if (sort === 'size-asc')  filtered.sort((a,b) => a.size - b.size);
  if (sort === 'type')      filtered.sort((a,b) => a.ext.localeCompare(b.ext));
  renderGallery();
}

function handleSearch() {
  applyFilter();
}

// Virtualization config
const CHUNK_SIZE = 40;
let renderedCount = 0;
let scrollObserver = null;
let imgObserver = null;

function renderGallery() {
  const gallery = document.getElementById('gallery');
  gallery.innerHTML = '';
  renderedCount = 0;
  document.getElementById('count-badge').textContent = filtered.length + ' photos';

  // Clean up previous observers
  if (scrollObserver) { scrollObserver.disconnect(); scrollObserver = null; }
  if (imgObserver) { imgObserver.disconnect(); imgObserver = null; }

  // Remove old sentinel
  const oldSentinel = document.getElementById('scroll-sentinel');
  if (oldSentinel) oldSentinel.remove();

  if (filtered.length === 0) return;

  // Image lazy-load observer: only decode images when visible
  imgObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      const imgEl = entry.target;
      if (entry.isIntersecting) {
        if (!imgEl.src || imgEl.src === '') {
          imgEl.src = imgEl.dataset.src;
        }
      }
    });
  }, { rootMargin: '200px 0px' });

  // Render first chunk
  renderChunk();

  // Scroll sentinel for infinite loading
  if (renderedCount < filtered.length) {
    createScrollSentinel();
  }
}

function createCardElement(img, idx) {
  const card = document.createElement('div');
  card.className = 'card';
  card.style.animationDelay = Math.min(idx * 0.03, 0.5) + 's';
  card.innerHTML = `
    <div class="card-img-wrap">
      <img class="card-img" data-src="${img.url}" alt="${img.name}">
      <button class="card-fav-btn ${img.isFavorite ? 'active' : ''}" data-path="${img.path}" title="Favorite">${img.isFavorite ? '♥' : '♡'}</button>
      <div class="card-overlay"><span class="overlay-icon">⤢</span></div>
    </div>
    <div class="card-body">
      <div class="card-title" title="${img.name}">${img.name}</div>
      <div class="card-meta">
        <span class="ext-tag">${img.ext}</span>
        <span>${humanSize(img.size)}</span>
      </div>
      ${img.aiTags && img.aiTags.length ? `<div class="ai-tags">${img.aiTags.slice(0,3).map(t => `<span class="ai-tag">${t}</span>`).join('')}</div>` : ''}
    </div>`;
  // Heart button click
  card.querySelector('.card-fav-btn').addEventListener('click', e => {
    e.stopPropagation();
    toggleCardFavorite(img, e.currentTarget);
  });
  card.addEventListener('click', () => openLb(idx));

  // Observe the image for lazy loading
  const imgEl = card.querySelector('.card-img');
  if (imgObserver) imgObserver.observe(imgEl);

  return card;
}

function renderChunk() {
  const gallery = document.getElementById('gallery');
  const end = Math.min(renderedCount + CHUNK_SIZE, filtered.length);

  const fragment = document.createDocumentFragment();
  for (let i = renderedCount; i < end; i++) {
    fragment.appendChild(createCardElement(filtered[i], i));
  }
  gallery.appendChild(fragment);
  renderedCount = end;

  // Update badge with rendered info
  if (renderedCount < filtered.length) {
    document.getElementById('count-badge').textContent = `${renderedCount} / ${filtered.length} photos`;
  } else {
    document.getElementById('count-badge').textContent = filtered.length + ' photos';
  }
}

function createScrollSentinel() {
  // Remove old sentinel first
  const old = document.getElementById('scroll-sentinel');
  if (old) old.remove();

  const sentinel = document.createElement('div');
  sentinel.id = 'scroll-sentinel';
  sentinel.className = 'scroll-sentinel';
  const galleryWrap = document.getElementById('gallery-wrap');
  galleryWrap.appendChild(sentinel);

  scrollObserver = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting && renderedCount < filtered.length) {
      renderChunk();
      // If still more to render, re-create sentinel
      if (renderedCount < filtered.length) {
        sentinel.remove();
        createScrollSentinel();
      } else {
        sentinel.remove();
        scrollObserver.disconnect();
      }
    }
  }, { rootMargin: '400px 0px' });

  scrollObserver.observe(sentinel);
}

function showUI() {
  document.getElementById('empty-state').style.display = 'none';
  document.getElementById('toolbar').style.display = 'flex';
  document.getElementById('gallery-wrap').style.display = 'block';
  document.getElementById('view-toggle').style.display = 'flex';
  document.getElementById('search-container').style.display = 'flex';
}

function setView(v) {
  const g = document.getElementById('gallery');
  document.getElementById('grid-btn').classList.toggle('active', v==='grid');
  document.getElementById('list-btn').classList.toggle('active', v==='list');
  g.classList.toggle('list-view', v==='list');
}

// Lightbox
function openLb(idx) {
  lbIndex = idx;
  renderLb();
  document.getElementById('lightbox').classList.add('open');
  document.body.style.overflow = 'hidden';
}

function renderLb() {
  const img = filtered[lbIndex];
  const el = document.getElementById('lb-img');
  resetZoom();
  el.style.opacity = 0;
  el.src = img.url;
  el.onload = () => { el.style.opacity = 1; };
  document.getElementById('lb-caption').textContent = img.name;
  document.getElementById('lb-sub').textContent = humanSize(img.size) + '  ·  ' + img.ext.toUpperCase() + '  ·  ' + (lbIndex+1) + ' / ' + filtered.length;
  // Update lightbox favorite button
  const lbFavBtn = document.getElementById('lb-fav-btn');
  lbFavBtn.classList.toggle('active', img.isFavorite);
  lbFavBtn.innerHTML = img.isFavorite ? '♥' : '♡';
  // Render AI tags in lightbox
  let lbAiTagsEl = document.getElementById('lb-ai-tags');
  if (!lbAiTagsEl) {
    lbAiTagsEl = document.createElement('div');
    lbAiTagsEl.id = 'lb-ai-tags';
    lbAiTagsEl.className = 'lb-ai-tags';
    document.getElementById('lb-sub').after(lbAiTagsEl);
  }
  if (img.aiTags && img.aiTags.length) {
    lbAiTagsEl.innerHTML = img.aiTags.map(t => `<span class="lb-ai-tag">${t}</span>`).join('');
    lbAiTagsEl.style.display = '';
  } else {
    lbAiTagsEl.innerHTML = '';
    lbAiTagsEl.style.display = 'none';
  }

  // Render detected faces strip in lightbox
  let lbFacesStrip = document.getElementById('lb-faces-strip');
  if (!lbFacesStrip) {
    lbFacesStrip = document.createElement('div');
    lbFacesStrip.id = 'lb-faces-strip';
    lbFacesStrip.className = 'lb-faces-strip';
    lbAiTagsEl.after(lbFacesStrip);
  }
  if (img.faces && img.faces.length) {
    lbFacesStrip.innerHTML = `
      <span class="lb-faces-label">Faces:</span>
      ${img.faces.map(f => {
        const person = peopleList.find(p => p.id === f.personId);
        if (!person) return '';
        return `
          <div class="lb-face-pill" onclick="closeLb(); filterByPerson('${person.id}')" title="Filter by ${person.name}">
            <img class="lb-face-avatar" src="${f.avatarUrl || person.avatarUrl}" />
            <span>${person.name}</span>
          </div>
        `;
      }).join('')}
    `;
    lbFacesStrip.style.display = 'flex';
  } else {
    lbFacesStrip.innerHTML = '';
    lbFacesStrip.style.display = 'none';
  }

  renderExif();
}

function closeLb() {
  document.getElementById('lightbox').classList.remove('open');
  document.body.style.overflow = '';
  isExifVisible = false;
  document.getElementById('lb-exif').classList.remove('show');
  stopSlideshow();
}

let isExifVisible = false;

function toggleExif() {
  isExifVisible = !isExifVisible;
  const exifEl = document.getElementById('lb-exif');
  if (isExifVisible) {
    exifEl.classList.add('show');
    renderExif();
  } else {
    exifEl.classList.remove('show');
  }
}

function renderExif() {
  if (!isExifVisible) return;
  const img = filtered[lbIndex];
  const exifEl = document.getElementById('lb-exif');
  
  if (window.EXIF && img.file) {
    exifEl.innerHTML = '<div style="color:rgba(255,255,255,0.5);font-size:13px;text-align:center;">Extracting metadata...</div>';
    EXIF.getData(img.file, function() {
      const make = EXIF.getTag(this, "Make") || "Unknown";
      const model = EXIF.getTag(this, "Model") || "Unknown";
      const iso = EXIF.getTag(this, "ISOSpeedRatings") || "-";
      const fNumberRaw = EXIF.getTag(this, "FNumber");
      const fNumber = fNumberRaw ? "f/" + (typeof fNumberRaw.valueOf === 'function' ? fNumberRaw.valueOf() : fNumberRaw) : "-";
      const expRaw = EXIF.getTag(this, "ExposureTime");
      const exposure = expRaw ? "1/" + Math.round(1/(typeof expRaw.valueOf === 'function' ? expRaw.valueOf() : expRaw)) + "s" : "-";
      const focalRaw = EXIF.getTag(this, "FocalLength");
      const focal = focalRaw ? (typeof focalRaw.valueOf === 'function' ? focalRaw.valueOf() : focalRaw) + "mm" : "-";
      const date = EXIF.getTag(this, "DateTimeOriginal") || EXIF.getTag(this, "DateTime") || "-";
      
      const hasData = make !== "Unknown" || model !== "Unknown" || iso !== "-" || fNumber !== "-" || exposure !== "-" || focal !== "-";
      
      if (!hasData) {
        exifEl.innerHTML = '<div style="color:rgba(255,255,255,0.5);font-size:13px;text-align:center;">No EXIF data found.</div>';
        return;
      }
      
      exifEl.innerHTML = `
        <div class="exif-grid">
          <div class="exif-item"><span class="exif-label">Camera</span><span class="exif-val" title="${make} ${model}">${make} ${model}</span></div>
          <div class="exif-item"><span class="exif-label">Aperture</span><span class="exif-val">${fNumber}</span></div>
          <div class="exif-item"><span class="exif-label">Shutter</span><span class="exif-val">${exposure}</span></div>
          <div class="exif-item"><span class="exif-label">ISO</span><span class="exif-val">${iso}</span></div>
          <div class="exif-item"><span class="exif-label">Focal Length</span><span class="exif-val">${focal}</span></div>
          <div class="exif-item"><span class="exif-label">Date</span><span class="exif-val">${date}</span></div>
        </div>
      `;
    });
  } else {
    exifEl.innerHTML = '<div style="color:rgba(255,255,255,0.5);font-size:13px;text-align:center;">EXIF reading unavailable.</div>';
  }
}

function lbNav(dir) {
  lbIndex = (lbIndex + dir + filtered.length) % filtered.length;
  renderLb();
}

// Toggle favorite from a card
function toggleCardFavorite(img, btnEl) {
  img.isFavorite = !img.isFavorite;
  if (img.isFavorite) {
    favoritesSet.add(img.path);
    saveFavorite(img.path);
    btnEl.classList.add('active');
    btnEl.innerHTML = '♥';
  } else {
    favoritesSet.delete(img.path);
    removeFavorite(img.path);
    btnEl.classList.remove('active');
    btnEl.innerHTML = '♡';
  }
  btnEl.classList.remove('pop');
  void btnEl.offsetWidth; // trigger reflow for re-animation
  btnEl.classList.add('pop');
}

// Toggle favorite from lightbox
function toggleLbFavorite() {
  const img = filtered[lbIndex];
  img.isFavorite = !img.isFavorite;
  if (img.isFavorite) {
    favoritesSet.add(img.path);
    saveFavorite(img.path);
  } else {
    favoritesSet.delete(img.path);
    removeFavorite(img.path);
  }
  const lbFavBtn = document.getElementById('lb-fav-btn');
  lbFavBtn.classList.toggle('active', img.isFavorite);
  lbFavBtn.innerHTML = img.isFavorite ? '♥' : '♡';
}

// Slideshow
let slideshowInterval = null;
let isSlideshowPlaying = false;

function toggleSlideshow() {
  const btn = document.getElementById('lb-play-btn');
  if (isSlideshowPlaying) {
    stopSlideshow();
  } else {
    isSlideshowPlaying = true;
    btn.innerHTML = '⏸';
    const speed = parseInt(document.getElementById('lb-speed-select').value, 10) || 4000;
    slideshowInterval = setInterval(() => {
      lbNav(1);
    }, speed);
  }
}

function stopSlideshow() {
  if (slideshowInterval) clearInterval(slideshowInterval);
  isSlideshowPlaying = false;
  const btn = document.getElementById('lb-play-btn');
  if (btn) btn.innerHTML = '▶';
}

function updateSlideshowSpeed() {
  if (isSlideshowPlaying) {
    stopSlideshow();
    toggleSlideshow();
  }
}

// Zoom and Pan
let lbZoom = 1;
let lbPanX = 0;
let lbPanY = 0;
let isPanning = false;
let startX = 0;
let startY = 0;

function resetZoom() {
  lbZoom = 1;
  lbPanX = 0;
  lbPanY = 0;
  updateZoomPan();
}

function updateZoomPan() {
  const el = document.getElementById('lb-img');
  if (lbZoom <= 1) {
    lbZoom = 1;
    lbPanX = 0;
    lbPanY = 0;
    el.style.transform = '';
    el.classList.remove('zoomed');
  } else {
    el.style.transform = `translate(${lbPanX}px, ${lbPanY}px) scale(${lbZoom})`;
    el.classList.add('zoomed');
  }
}

const lbImgEl = document.getElementById('lb-img');

lbImgEl.addEventListener('wheel', e => {
  e.preventDefault();
  const zoomStep = 0.15;
  if (e.deltaY < 0) {
    lbZoom = Math.min(lbZoom + zoomStep, 5); // max 5x
  } else {
    lbZoom = Math.max(lbZoom - zoomStep, 1); // min 1x
  }
  updateZoomPan();
});

lbImgEl.addEventListener('mousedown', e => {
  if (lbZoom <= 1) return;
  e.preventDefault();
  isPanning = true;
  startX = e.clientX - lbPanX;
  startY = e.clientY - lbPanY;
});

window.addEventListener('mousemove', e => {
  if (!isPanning) return;
  lbPanX = e.clientX - startX;
  lbPanY = e.clientY - startY;
  updateZoomPan();
});

window.addEventListener('mouseup', () => {
  isPanning = false;
});

document.getElementById('lightbox').addEventListener('click', function(e) {
  if (e.target === this) closeLb();
});

document.addEventListener('keydown', e => {
  const lb = document.getElementById('lightbox');
  const isLbOpen = lb.classList.contains('open');
  const searchInput = document.getElementById('search-input');
  const isTyping = document.activeElement === searchInput;

  // Global shortcuts (work outside lightbox too)
  if (!isTyping) {
    // "/" to focus search
    if (e.key === '/' && searchInput && searchInput.offsetParent !== null) {
      e.preventDefault();
      searchInput.focus();
      return;
    }
    // "?" to toggle keyboard help
    if (e.key === '?') {
      e.preventDefault();
      toggleKbHelp();
      return;
    }
  }

  // Escape always closes whatever is open
  if (e.key === 'Escape') {
    if (isTyping) { searchInput.blur(); return; }
    const helpEl = document.getElementById('kb-help-overlay');
    if (helpEl && helpEl.classList.contains('open')) { toggleKbHelp(); return; }
    if (isLbOpen) { closeLb(); return; }
  }

  if (!isLbOpen) return;

  // Lightbox-specific shortcuts
  switch (e.key) {
    case 'ArrowRight':
      e.preventDefault();
      lbNav(1);
      break;
    case 'ArrowLeft':
      e.preventDefault();
      lbNav(-1);
      break;
    case 'f':
    case 'F':
      e.preventDefault();
      toggleFullscreen();
      break;
    case ' ':
      e.preventDefault();
      toggleSlideshow();
      break;
    case 'l':
    case 'L':
      e.preventDefault();
      toggleLbFavorite();
      break;
    case 'i':
    case 'I':
      e.preventDefault();
      toggleExif();
      break;
    case 'r':
    case 'R':
      e.preventDefault();
      resetZoom();
      break;
    case '+':
    case '=':
      e.preventDefault();
      lbZoom = Math.min(lbZoom + 0.25, 5);
      updateZoomPan();
      break;
    case '-':
    case '_':
      e.preventDefault();
      lbZoom = Math.max(lbZoom - 0.25, 1);
      updateZoomPan();
      break;
    case 'e':
    case 'E':
      e.preventDefault();
      openEditor();
      break;
  }
});

// Fullscreen toggle
function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {});
  } else {
    document.exitFullscreen().catch(() => {});
  }
}

// Keyboard help overlay
function toggleKbHelp() {
  let overlay = document.getElementById('kb-help-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'kb-help-overlay';
    overlay.className = 'kb-help-overlay';
    overlay.innerHTML = `
      <div class="kb-help-card">
        <div class="kb-help-header">
          <h3>Keyboard Shortcuts</h3>
          <button class="kb-help-close" onclick="toggleKbHelp()">✕</button>
        </div>
        <div class="kb-help-grid">
          <div class="kb-group">
            <div class="kb-group-title">Navigation</div>
            <div class="kb-row"><kbd>←</kbd><kbd>→</kbd><span>Previous / Next image</span></div>
            <div class="kb-row"><kbd>Esc</kbd><span>Close lightbox or overlay</span></div>
            <div class="kb-row"><kbd>/</kbd><span>Focus search bar</span></div>
          </div>
          <div class="kb-group">
            <div class="kb-group-title">Viewing</div>
            <div class="kb-row"><kbd>F</kbd><span>Toggle fullscreen</span></div>
            <div class="kb-row"><kbd>+</kbd><kbd>−</kbd><span>Zoom in / out</span></div>
            <div class="kb-row"><kbd>R</kbd><span>Reset zoom</span></div>
          </div>
          <div class="kb-group">
            <div class="kb-group-title">Actions</div>
            <div class="kb-row"><kbd>Space</kbd><span>Play / pause slideshow</span></div>
            <div class="kb-row"><kbd>L</kbd><span>Toggle favorite</span></div>
            <div class="kb-row"><kbd>I</kbd><span>Toggle EXIF info</span></div>
            <div class="kb-row"><kbd>?</kbd><span>Show this help</span></div>
          </div>
        </div>
      </div>`;
    overlay.addEventListener('click', function(ev) {
      if (ev.target === this) toggleKbHelp();
    });
    document.body.appendChild(overlay);
    requestAnimationFrame(() => overlay.classList.add('open'));
  } else {
    if (overlay.classList.contains('open')) {
      overlay.classList.remove('open');
      setTimeout(() => overlay.remove(), 250);
    } else {
      overlay.classList.add('open');
    }
  }
}

// Drag and Drop Handling
const dragOverlay = document.getElementById('drag-overlay');
let dragCounter = 0;

window.addEventListener('dragenter', e => {
  e.preventDefault();
  dragCounter++;
  dragOverlay.classList.add('active');
});

window.addEventListener('dragleave', e => {
  e.preventDefault();
  dragCounter--;
  if (dragCounter === 0) dragOverlay.classList.remove('active');
});

window.addEventListener('dragover', e => {
  e.preventDefault();
});

window.addEventListener('drop', async e => {
  e.preventDefault();
  dragCounter = 0;
  dragOverlay.classList.remove('active');

  const items = e.dataTransfer.items;
  if (!items) return;

  const files = [];
  const promises = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind === 'file') {
      const entry = item.webkitGetAsEntry();
      if (entry) {
        promises.push(traverseEntry(entry, files));
      }
    }
  }

  await Promise.all(promises);
  if (files.length > 0) {
    loadFolder(files);
  } else {
    alert('No supported image files found.');
  }
});

function traverseEntry(entry, files) {
  return new Promise((resolve) => {
    if (entry.isFile) {
      entry.file(file => {
        // Mock webkitRelativePath for loadFolder category logic
        Object.defineProperty(file, 'webkitRelativePath', {
          value: entry.fullPath.replace(/^\//, '')
        });
        files.push(file);
        resolve();
      });
    } else if (entry.isDirectory) {
      const dirReader = entry.createReader();
      dirReader.readEntries(entries => {
        const promises = entries.map(e => traverseEntry(e, files));
        Promise.all(promises).then(resolve);
      });
    } else {
      resolve();
    }
  });
}

// ========= IMAGE EDITOR =========
let editorOriginalImg = null;  // HTMLImageElement of the original
let editorRotation = 0;
let editorFlipHFlag = false;
let editorFlipVFlag = false;
let editorCropMode = false;
let cropRect = null;
let cropStart = null;

function openEditor() {
  const img = filtered[lbIndex];
  if (!img) return;

  // Load the image into an HTMLImageElement for canvas drawing
  editorOriginalImg = new Image();
  editorOriginalImg.onload = () => {
    editorRotation = 0;
    editorFlipHFlag = false;
    editorFlipVFlag = false;
    editorCropMode = false;
    cropRect = null;
    resetSliders();
    drawEditorCanvas();
    document.getElementById('editor-overlay').classList.add('open');
  };
  editorOriginalImg.src = img.url;
}

function closeEditor() {
  document.getElementById('editor-overlay').classList.remove('open');
  editorCropMode = false;
  document.getElementById('crop-overlay').style.display = 'none';
  document.getElementById('crop-toggle-btn').classList.remove('active');
  document.getElementById('crop-apply-btn').style.display = 'none';
}

function resetSliders() {
  document.getElementById('slider-brightness').value = 0;
  document.getElementById('slider-contrast').value = 0;
  document.getElementById('slider-saturation').value = 0;
  document.getElementById('val-brightness').textContent = '0';
  document.getElementById('val-contrast').textContent = '0';
  document.getElementById('val-saturation').textContent = '0';
}

function resetEditor() {
  editorRotation = 0;
  editorFlipHFlag = false;
  editorFlipVFlag = false;
  editorCropMode = false;
  cropRect = null;
  document.getElementById('crop-overlay').style.display = 'none';
  document.getElementById('crop-toggle-btn').classList.remove('active');
  document.getElementById('crop-apply-btn').style.display = 'none';
  resetSliders();
  drawEditorCanvas();
}

function onEditorSlider() {
  document.getElementById('val-brightness').textContent = document.getElementById('slider-brightness').value;
  document.getElementById('val-contrast').textContent = document.getElementById('slider-contrast').value;
  document.getElementById('val-saturation').textContent = document.getElementById('slider-saturation').value;
  drawEditorCanvas();
}

function drawEditorCanvas() {
  if (!editorOriginalImg) return;
  const canvas = document.getElementById('editor-canvas');
  const ctx = canvas.getContext('2d');

  const srcW = editorOriginalImg.naturalWidth;
  const srcH = editorOriginalImg.naturalHeight;

  // Determine canvas size based on rotation
  const isRotated = Math.abs(editorRotation % 180) === 90;
  canvas.width  = isRotated ? srcH : srcW;
  canvas.height = isRotated ? srcW : srcH;

  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((editorRotation * Math.PI) / 180);
  ctx.scale(editorFlipHFlag ? -1 : 1, editorFlipVFlag ? -1 : 1);
  ctx.drawImage(editorOriginalImg, -srcW / 2, -srcH / 2, srcW, srcH);
  ctx.restore();

  // Apply brightness, contrast, saturation via pixel manipulation
  const brightness = parseInt(document.getElementById('slider-brightness').value);
  const contrast = parseInt(document.getElementById('slider-contrast').value);
  const saturation = parseInt(document.getElementById('slider-saturation').value);

  if (brightness !== 0 || contrast !== 0 || saturation !== 0) {
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;
    const contrastFactor = (259 * (contrast + 255)) / (255 * (259 - contrast));

    for (let i = 0; i < data.length; i += 4) {
      let r = data[i], g = data[i + 1], b = data[i + 2];

      // Brightness
      r += brightness * 2.55;
      g += brightness * 2.55;
      b += brightness * 2.55;

      // Contrast
      r = contrastFactor * (r - 128) + 128;
      g = contrastFactor * (g - 128) + 128;
      b = contrastFactor * (b - 128) + 128;

      // Saturation
      if (saturation !== 0) {
        const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const s = 1 + saturation / 100;
        r = gray + s * (r - gray);
        g = gray + s * (g - gray);
        b = gray + s * (b - gray);
      }

      data[i]     = Math.max(0, Math.min(255, r));
      data[i + 1] = Math.max(0, Math.min(255, g));
      data[i + 2] = Math.max(0, Math.min(255, b));
    }
    ctx.putImageData(imageData, 0, 0);
  }
}

function editorRotate(deg) {
  editorRotation = (editorRotation + deg + 360) % 360;
  drawEditorCanvas();
}

function editorFlipH() {
  editorFlipHFlag = !editorFlipHFlag;
  drawEditorCanvas();
}

function editorFlipV() {
  editorFlipVFlag = !editorFlipVFlag;
  drawEditorCanvas();
}

// Crop functionality
function toggleCropMode() {
  editorCropMode = !editorCropMode;
  const toggleBtn = document.getElementById('crop-toggle-btn');
  const applyBtn = document.getElementById('crop-apply-btn');
  const overlay = document.getElementById('crop-overlay');

  toggleBtn.classList.toggle('active', editorCropMode);
  if (editorCropMode) {
    applyBtn.style.display = '';
    overlay.style.display = 'block';
    overlay.style.pointerEvents = 'auto';

    // Center the default crop box (50% size) exactly on the canvas
    const canvas = document.getElementById('editor-canvas');
    const wrap = document.querySelector('.editor-canvas-wrap');
    if (canvas && wrap) {
      const canvasRect = canvas.getBoundingClientRect();
      const wrapRect = wrap.getBoundingClientRect();

      const w = canvasRect.width * 0.5;
      const h = canvasRect.height * 0.5;
      const x = canvasRect.left + (canvasRect.width - w) / 2;
      const y = canvasRect.top + (canvasRect.height - h) / 2;

      overlay.style.left = (x - wrapRect.left) + 'px';
      overlay.style.top = (y - wrapRect.top) + 'px';
      overlay.style.width = w + 'px';
      overlay.style.height = h + 'px';
    } else {
      overlay.style.left = '25%';
      overlay.style.top = '25%';
      overlay.style.width = '50%';
      overlay.style.height = '50%';
    }
    cropRect = { xPct: 0.25, yPct: 0.25, wPct: 0.5, hPct: 0.5 };
    initCropDrag();
  } else {
    applyBtn.style.display = 'none';
    overlay.style.display = 'none';
    overlay.style.pointerEvents = 'none';
    cropRect = null;
  }
}

function initCropDrag() {
  const wrap = document.querySelector('.editor-canvas-wrap');
  const canvas = document.getElementById('editor-canvas');
  const overlay = document.getElementById('crop-overlay');
  let dragging = false;
  let startPos = null;

  const onMouseDown = (e) => {
    if (!editorCropMode || !canvas) return;
    dragging = true;
    
    const canvasRect = canvas.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();

    // Clamp start coordinate exactly to canvas visual boundary
    const startX = Math.max(canvasRect.left, Math.min(e.clientX, canvasRect.right));
    const startY = Math.max(canvasRect.top, Math.min(e.clientY, canvasRect.bottom));

    startPos = { x: startX, y: startY };
    
    overlay.style.left = (startX - wrapRect.left) + 'px';
    overlay.style.top = (startY - wrapRect.top) + 'px';
    overlay.style.width = '0px';
    overlay.style.height = '0px';
    overlay.style.pointerEvents = 'auto';
    e.preventDefault();
  };

  const onMouseMove = (e) => {
    if (!dragging || !startPos || !canvas) return;

    const canvasRect = canvas.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();

    // Clamp current coordinate to canvas visual boundary
    const curX = Math.max(canvasRect.left, Math.min(e.clientX, canvasRect.right));
    const curY = Math.max(canvasRect.top, Math.min(e.clientY, canvasRect.bottom));

    const x = Math.min(startPos.x, curX);
    const y = Math.min(startPos.y, curY);
    const w = Math.abs(curX - startPos.x);
    const h = Math.abs(curY - startPos.y);

    overlay.style.left = (x - wrapRect.left) + 'px';
    overlay.style.top = (y - wrapRect.top) + 'px';
    overlay.style.width = w + 'px';
    overlay.style.height = h + 'px';

    // Store crop percentage relative to the canvas itself
    cropRect = {
      xPct: (x - canvasRect.left) / canvasRect.width,
      yPct: (y - canvasRect.top) / canvasRect.height,
      wPct: w / canvasRect.width,
      hPct: h / canvasRect.height
    };
  };

  const onMouseUp = () => { dragging = false; };

  // Clean up old listeners
  wrap._cropDown && wrap.removeEventListener('mousedown', wrap._cropDown);
  wrap._cropMove && window.removeEventListener('mousemove', wrap._cropMove);
  wrap._cropUp && window.removeEventListener('mouseup', wrap._cropUp);

  wrap.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);

  wrap._cropDown = onMouseDown;
  wrap._cropMove = onMouseMove;
  wrap._cropUp = onMouseUp;
}

function applyCrop() {
  if (!cropRect || !editorOriginalImg) return;
  const canvas = document.getElementById('editor-canvas');
  const ctx = canvas.getContext('2d');

  // Calculate actual pixel coordinates on the canvas
  const cx = Math.round(cropRect.xPct * canvas.width);
  const cy = Math.round(cropRect.yPct * canvas.height);
  const cw = Math.round(cropRect.wPct * canvas.width);
  const ch = Math.round(cropRect.hPct * canvas.height);

  if (cw < 10 || ch < 10) return; // too small

  // Get the cropped pixel data
  const cropData = ctx.getImageData(cx, cy, cw, ch);

  // Create a temp image from the current canvas state as the new "original"
  const tempCanvas = document.createElement('canvas');
  tempCanvas.width = cw;
  tempCanvas.height = ch;
  tempCanvas.getContext('2d').putImageData(cropData, 0, 0);

  const newImg = new Image();
  newImg.onload = () => {
    editorOriginalImg = newImg;
    editorRotation = 0;
    editorFlipHFlag = false;
    editorFlipVFlag = false;
    resetSliders();
    drawEditorCanvas();
    toggleCropMode(); // exit crop mode
  };
  newImg.src = tempCanvas.toDataURL('image/png');
}

function saveEditedImage() {
  const canvas = document.getElementById('editor-canvas');
  const link = document.createElement('a');
  const img = filtered[lbIndex];
  link.download = (img ? img.name : 'edited') + '_edited.png';
  link.href = canvas.toDataURL('image/png');
  link.click();
  closeEditor();
}

// ========= AI AUTO-TAGGING (MobileNet) =========
let mobilenetModel = null;
let aiTagging = false;

async function loadMobileNet() {
  if (mobilenetModel) return mobilenetModel;
  mobilenetModel = await mobilenet.load({ version: 2, alpha: 1.0 });
  return mobilenetModel;
}

function cleanLabel(rawLabel) {
  // MobileNet labels look like "Egyptian cat" or "laptop, laptop computer"
  // Take the first comma-separated part, lowercase it, clean up
  return rawLabel.split(',')[0].trim().toLowerCase();
}

async function classifyImage(model, imgObj) {
  return new Promise((resolve) => {
    const tempImg = new Image();
    tempImg.onload = async () => {
      try {
        const predictions = await model.classify(tempImg, 5);
        // Filter to confidence > 0.08 and take top 4 unique labels
        const seen = new Set();
        const tags = [];
        for (const p of predictions) {
          if (p.probability < 0.08) continue;
          const label = cleanLabel(p.className);
          if (!seen.has(label)) {
            seen.add(label);
            tags.push(label);
          }
          if (tags.length >= 4) break;
        }
        resolve(tags);
      } catch {
        resolve([]);
      }
    };
    tempImg.onerror = () => resolve([]);
    tempImg.src = imgObj.url;
  });
}

async function runAutoTag() {
  if (aiTagging || allImages.length === 0) return;
  aiTagging = true;

  const btn = document.getElementById('ai-tag-btn');
  btn.classList.add('running');

  const overlay = document.getElementById('ai-progress-overlay');
  const titleEl = document.getElementById('ai-progress-title');
  const subEl = document.getElementById('ai-progress-sub');
  const barEl = document.getElementById('ai-progress-bar');
  const countEl = document.getElementById('ai-progress-count');

  overlay.classList.add('open');
  titleEl.textContent = 'Loading AI Model…';
  subEl.textContent = 'MobileNet v2 is being downloaded to your browser';
  barEl.style.width = '0%';
  countEl.textContent = '';

  try {
    const model = await loadMobileNet();

    titleEl.textContent = 'Tagging Images…';
    subEl.textContent = 'Running classification entirely on your device';

    const total = allImages.length;

    for (let i = 0; i < total; i++) {
      const img = allImages[i];
      // Skip already tagged
      if (img.aiTags && img.aiTags.length > 0) {
        const pct = Math.round(((i + 1) / total) * 100);
        barEl.style.width = pct + '%';
        countEl.textContent = `${i + 1} / ${total}`;
        continue;
      }

      const tags = await classifyImage(model, img);
      img.aiTags = tags;

      const pct = Math.round(((i + 1) / total) * 100);
      barEl.style.width = pct + '%';
      countEl.textContent = `${i + 1} / ${total}`;

      // Yield to UI every 5 images
      if (i % 5 === 0) {
        await new Promise(r => setTimeout(r, 0));
      }
    }

    titleEl.textContent = 'Tagging Complete ✓';
    subEl.textContent = `${total} images analyzed — tags are now searchable`;
    barEl.style.width = '100%';

    // Build tag filter buttons
    buildAiTagFilters();

    // Re-render gallery to show tags on cards
    applyFilter();

    // Close overlay after a short delay
    setTimeout(() => {
      overlay.classList.remove('open');
    }, 1500);

  } catch (err) {
    titleEl.textContent = 'Error';
    subEl.textContent = err.message || 'Failed to load AI model. Check your internet connection.';
    setTimeout(() => overlay.classList.remove('open'), 3000);
  }

  btn.classList.remove('running');
  aiTagging = false;
}

function buildAiTagFilters() {
  // Collect all unique tags and count occurrences
  const tagCount = {};
  allImages.forEach(img => {
    if (img.aiTags) {
      img.aiTags.forEach(t => {
        tagCount[t] = (tagCount[t] || 0) + 1;
      });
    }
  });

  // Sort by frequency, take top 12
  const topTags = Object.entries(tagCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(e => e[0]);

  // Remove old AI tag filter buttons
  document.querySelectorAll('.filter-btn.ai-filter').forEach(b => b.remove());

  const badge = document.getElementById('count-badge');
  const toolbar = document.getElementById('toolbar');

  topTags.forEach(tag => {
    const btn = document.createElement('button');
    btn.className = 'filter-btn ai-filter';
    btn.innerHTML = `<span style="color:#a855f7">✦</span> ${tag}`;
    btn.onclick = () => filterByAiTag(tag, btn);
    toolbar.insertBefore(btn, badge);
  });
}

function filterByAiTag(tag, btn) {
  activeCat = 'ai-tag:' + tag;
  document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  applyFilter();
}

// ========= FACE RECOGNITION & PEOPLE ALBUMS (face-api.js) =========
let faceapiLoaded = false;
let faceapiLoading = false;
let peopleList = [];

async function ensureFaceApiLoaded() {
  if (faceapiLoaded) return;
  if (faceapiLoading) return;
  faceapiLoading = true;
  
  const progressOverlay = document.getElementById('ai-progress-overlay');
  const progressTitle = document.getElementById('ai-progress-title');
  const progressSub = document.getElementById('ai-progress-sub');
  const progressBar = document.getElementById('ai-progress-bar');
  const progressCount = document.getElementById('ai-progress-count');
  
  progressTitle.innerText = "Loading Face Recognition AI…";
  progressSub.innerText = "Downloading neural network weights (approx. 5MB)";
  progressBar.style.width = "30%";
  progressCount.innerText = "Setting up models...";
  progressOverlay.classList.add('open');
  
  try {
    const MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/';
    await Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_URL),
      faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
      faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL)
    ]);
    faceapiLoaded = true;
  } catch (err) {
    console.error("Failed to load FaceAPI models:", err);
    alert("Failed to download Face Recognition models. Make sure you are online and try again.");
    progressOverlay.classList.remove('open');
    throw err;
  } finally {
    faceapiLoading = false;
  }
}

async function runFaceRecognition() {
  if (allImages.length === 0) {
    alert("Please select and load a folder first!");
    return;
  }
  
  try {
    await ensureFaceApiLoaded();
  } catch (e) {
    return;
  }
  
  const progressOverlay = document.getElementById('ai-progress-overlay');
  const progressTitle = document.getElementById('ai-progress-title');
  const progressSub = document.getElementById('ai-progress-sub');
  const progressBar = document.getElementById('ai-progress-bar');
  const progressCount = document.getElementById('ai-progress-count');
  
  progressTitle.innerText = "Scanning for Faces…";
  progressBar.style.width = "0%";
  progressCount.innerText = "Starting analysis...";
  progressOverlay.classList.add('open');
  
  const total = allImages.length;
  let scannedCount = 0;
  let detectedFacesCount = 0;
  
  // Clear any existing albums and filters
  peopleList = [];
  activeCat = 'all';
  document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
  const allBtn = document.querySelector('.filter-btn');
  if (allBtn) allBtn.classList.add('active');
  
  for (let i = 0; i < total; i++) {
    const imgObj = allImages[i];
    progressSub.innerText = `Scanning: ${imgObj.name}`;
    
    try {
      // Load local image blob as Image element
      const imgElement = await new Promise((resolve, reject) => {
        const tempImg = new Image();
        tempImg.onload = () => resolve(tempImg);
        tempImg.onerror = reject;
        tempImg.src = imgObj.url;
      });
      
      // Perform SsdMobilenet face detection and face descriptor extraction
      const detections = await faceapi.detectAllFaces(imgElement)
        .withFaceLandmarks()
        .withFaceDescriptors();
      
      imgObj.faces = [];
      
      if (detections && detections.length > 0) {
        for (const det of detections) {
          const box = det.detection.box;
          const descriptor = det.descriptor;
          
          // Crop detected face to canvas to save as circular avatar
          const tempCanvas = document.createElement('canvas');
          tempCanvas.width = 120;
          tempCanvas.height = 120;
          const tempCtx = tempCanvas.getContext('2d');
          
          // Apply some margin around face boundary for visual context
          const margin = 0.25;
          const mx = Math.max(0, box.x - box.width * margin);
          const my = Math.max(0, box.y - box.height * margin);
          const mw = Math.min(imgElement.width - mx, box.width * (1 + margin * 2));
          const mh = Math.min(imgElement.height - my, box.height * (1 + margin * 2));
          
          tempCtx.drawImage(imgElement, mx, my, mw, mh, 0, 0, 120, 120);
          const avatarUrl = tempCanvas.toDataURL('image/jpeg', 0.85);
          
          // Compare descriptor mathematically against existing people
          let matchedPerson = null;
          let minDistance = 0.55; // match threshold
          
          for (const p of peopleList) {
            const dist = euclideanDistance(descriptor, p.descriptor);
            if (dist < minDistance) {
              minDistance = dist;
              matchedPerson = p;
            }
          }
          
          if (matchedPerson) {
            matchedPerson.photosCount++;
            // Slowly adjust average descriptor with the new matched face
            for (let k = 0; k < 128; k++) {
              matchedPerson.descriptor[k] = (matchedPerson.descriptor[k] * 0.8) + (descriptor[k] * 0.2);
            }
            imgObj.faces.push({
              personId: matchedPerson.id,
              avatarUrl: avatarUrl
            });
          } else {
            // Unsupervised creation of a new Person album
            const personId = "person_" + Date.now() + "_" + Math.random().toString(36).substr(2, 4);
            const newPerson = {
              id: personId,
              name: `Person ${peopleList.length + 1}`,
              descriptor: new Float32Array(descriptor),
              avatarUrl: avatarUrl,
              photosCount: 1
            };
            peopleList.push(newPerson);
            imgObj.faces.push({
              personId: personId,
              avatarUrl: avatarUrl
            });
          }
          detectedFacesCount++;
        }
      }
    } catch (err) {
      console.warn(`Could not run face scan on ${imgObj.name}:`, err);
    }
    
    scannedCount++;
    const pct = Math.round((scannedCount / total) * 100);
    progressBar.style.width = pct + "%";
    progressCount.innerText = `${scannedCount} / ${total} scanned (${detectedFacesCount} faces found)`;
  }
  
  progressBar.style.width = "100%";
  progressSub.innerText = "Completed scanning gallery successfully!";
  
  setTimeout(() => {
    progressOverlay.classList.remove('open');
    renderPeopleBar();
    applyFilter();
  }, 1000);
}

function euclideanDistance(arr1, arr2) {
  let sum = 0;
  for (let i = 0; i < 128; i++) {
    const diff = arr1[i] - arr2[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

function renderPeopleBar() {
  const bar = document.getElementById('people-bar');
  const list = document.getElementById('people-list');
  
  if (peopleList.length === 0) {
    bar.style.display = 'none';
    return;
  }
  
  bar.style.display = 'block';
  list.innerHTML = peopleList.map(person => {
    const isActive = activeCat === 'person:' + person.id;
    return `
      <div class="people-item ${isActive ? 'active' : ''}" data-person-id="${person.id}" onclick="selectPerson('${person.id}')">
        <div class="people-avatar-wrap">
          <img class="people-avatar" src="${person.avatarUrl}" />
        </div>
        <div class="people-name-wrap">
          <span class="people-name" title="${person.name}">${person.name}</span>
          <span class="people-rename-btn" onclick="renamePerson('${person.id}', event)" title="Rename person">✏️</span>
        </div>
        <span class="people-count">${person.photosCount} ${person.photosCount === 1 ? 'photo' : 'photos'}</span>
      </div>
    `;
  }).join('');
}

function selectPerson(personId) {
  const item = document.querySelector(`.people-item[data-person-id="${personId}"]`);
  const isActive = item && item.classList.contains('active');
  
  document.querySelectorAll('.people-item').forEach(el => el.classList.remove('active'));
  
  if (isActive) {
    activeCat = 'all';
    const allBtn = document.querySelector('.filter-btn');
    if (allBtn) allBtn.classList.add('active');
  } else {
    if (item) item.classList.add('active');
    activeCat = 'person:' + personId;
    document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
  }
  
  applyFilter();
}

function filterByPerson(personId) {
  document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
  activeCat = 'person:' + personId;
  renderPeopleBar(); // will mark active card
  applyFilter();
}

function renamePerson(personId, event) {
  event.stopPropagation();
  const person = peopleList.find(p => p.id === personId);
  if (!person) return;
  
  const itemEl = document.querySelector(`.people-item[data-person-id="${personId}"]`);
  const nameEl = itemEl.querySelector('.people-name');
  if (!nameEl) return;
  
  const originalName = person.name;
  const input = document.createElement('input');
  input.className = 'people-rename-input';
  input.value = originalName;
  input.onclick = (e) => e.stopPropagation();
  
  const saveName = () => {
    const val = input.value.trim();
    if (val && val !== originalName) {
      person.name = val;
      renderPeopleBar();
      if (document.getElementById('lightbox').classList.contains('open')) {
        renderLb();
      }
    } else {
      renderPeopleBar();
    }
  };
  
  input.onblur = saveName;
  input.onkeydown = (e) => {
    if (e.key === 'Enter') {
      saveName();
    } else if (e.key === 'Escape') {
      input.value = originalName;
      input.blur();
    }
  };
  
  nameEl.replaceWith(input);
  input.focus();
  input.select();
}
