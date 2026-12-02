/* TAARAA OS Lucide Icon Helper */
(function (global) {
  function icon(name, size, cls) {
    var sz = size || 16;
    var c = cls ? ' ' + cls : '';
    return (
      '<i data-lucide="' +
      name +
      '" class="lucide-icon' +
      c +
      '" style="width:' +
      sz +
      'px;height:' +
      sz +
      'px;display:inline-block;vertical-align:middle;flex-shrink:0"></i>'
    );
  }

  function refreshIcons(root) {
    try {
      if (global.lucide && typeof global.lucide.createIcons === 'function') {
        if (root && root instanceof Element) {
          global.lucide.createIcons({ root: root });
        } else {
          global.lucide.createIcons();
        }
      }
    } catch (e) {
      // Ignore icon rendering glitches
    }
  }

  global.icon = icon;
  global.refreshIcons = refreshIcons;
})(window);
