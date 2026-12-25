import catalog from "../shared/timezones.json";
export const supportedTimeZones:readonly string[]=catalog.zones;
const supported=new Set(supportedTimeZones);
const aliases:Readonly<Record<string,string>>=catalog.aliases;

export function canonicalTimeZone(raw:unknown):string|undefined {
  if(typeof raw!=="string"||!raw.trim())return undefined;
  const value=raw.trim();
  const canonical=Object.prototype.hasOwnProperty.call(aliases,value)?aliases[value]:value;
  return supported.has(canonical)?canonical:undefined;
}

export function detectStationTimeZone(read:()=>unknown=()=>Intl.DateTimeFormat().resolvedOptions().timeZone){
  let detected:string|undefined;
  try{detected=canonicalTimeZone(read());}catch{detected=undefined;}
  return {value:detected||"UTC",automatic:Boolean(detected)};
}
