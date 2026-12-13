// Applies the saved theme before first paint (avoids a flash). External file so the CSP can forbid inline scripts.
(function () {
  var t = localStorage.getItem('gvs-theme') || 'system';
  var dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  if (dark) document.documentElement.classList.add('dark');
})();
