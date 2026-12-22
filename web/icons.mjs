const shapes = {
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  close: 'M6 6l12 12M6 18L18 6',
  external: 'M8 6h10v10M18 6L6 18',
  check: 'M9 12l2 2 5-5M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0',
  sliders: 'M3 6h4m4 0h10M3 18h10m4 0h4M7 3v6h4V3zM13 15v6h4v-6z',
  grid: 'M12 2L3 14h8l-1 8 11-13h-9l1-7z',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4',
}
for (const el of document.querySelectorAll('[data-i]'))
  el.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${shapes[el.dataset.i]}"/></svg>`
