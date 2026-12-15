// Profile names are relative to manifest.json, without the extension.
export const routes = {
  studio:['Studio'], backStudio:['Home','Clips'],
  apps:['Apps'], system:['System'], home:['Home'], backTasks:['Home'], tasks:['Tasks','Complete'], focus:['Focus']
};
export function destination(key, held) {
  const route = Object.hasOwn(routes,key) && routes[key];
  return route && (held >= 650 && route[1] || route[0]);
}

export const applications = Object.freeze({
  talk:'com.mrsuit.talking-head', suit:'app.mrsuit.desktop', orca:'com.stablyai.orca',
  epizen:'dev.epizen.desktop', obsidian:'md.obsidian'
});
