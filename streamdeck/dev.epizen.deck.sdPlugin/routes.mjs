// Profile names are relative to manifest.json, without the extension.
export const routes = {
  home:['Home'], backTasks:['Home'], tasks:['Tasks','Complete'], focus:['Focus']
};
export function destination(key, held) {
  const route = Object.hasOwn(routes,key) && routes[key];
  return route && (held >= 650 && route[1] || route[0]);
}
