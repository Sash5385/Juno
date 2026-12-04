// Палітра кольорів послуг (services.colorId → колір). Спільна для екрана послуг і плиток розкладу.
export const makePalette = ({GREEN, GOLD, BLUE, PURPLE, ACCENT, TEAL}) => [
  { id:"green",   name:"Зелений",    color:GREEN  },
  { id:"yellow",  name:"Жовтий",     color:GOLD   },
  { id:"blue",    name:"Синій",      color:BLUE   },
  { id:"purple",  name:"Фіолетовий", color:PURPLE },
  { id:"red",     name:"Червоний",   color:ACCENT },
  { id:"teal",    name:"Бірюзовий",  color:TEAL   },
  { id:"pink",    name:"Рожевий",    color:"#f472b6" },
  { id:"orange",  name:"Оранжевий",  color:"#fb923c" },
  { id:"indigo",  name:"Індиго",     color:"#818cf8" },
  { id:"lime",    name:"Лайм",       color:"#a3e635" },
];
// Колір послуги запису (null — послуги немає або без кольору)
export const serviceColorOf = (b, services, theme) => {
  const sv = (services || []).find(x => x && x.id === b.serviceId);
  if (!sv) return null;
  return makePalette(theme).find(p => p.id === sv.colorId)?.color || theme.GREEN;
};
