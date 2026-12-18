export function initializeGlobalTopbarMenus({document}) {
  const menus = [...document.querySelectorAll('.sidebar-footer .global-status-menu')];
  for (const menu of menus) menu.addEventListener('toggle', () => {
    if (menu.open) for (const other of menus) if (other !== menu) other.open = false;
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const menu = menus.find(item => item.open);
    if (!menu) return;
    const nested = document.activeElement?.closest('[data-execution-more][open]');
    const dismiss = nested && menu.contains(nested) ? nested : menu;
    event.preventDefault();
    event.stopImmediatePropagation();
    dismiss.open = false;
    dismiss.querySelector('summary').focus();
  }, true);
  document.addEventListener('click', event => {
    for (const menu of menus) {
      if (!menu.open) continue;
      if (!event.composedPath().includes(menu)) menu.open = false;
    }
  });
}
