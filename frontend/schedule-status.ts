/** Server-derived future slot, not a promise that a cassette is ready. */
export type BroadcastSlot={at:number;day:string;local_time:string};
export function validSlot(value:BroadcastSlot|undefined):value is BroadcastSlot{
  return !!value&&Number.isFinite(value.at)&&value.at>0&&/^\d{4}-\d{2}-\d{2}$/.test(value.day)&&/^([01]\d|2[0-3]):[0-5]\d$/.test(value.local_time)
}
export function timeRemaining(at:number,now:number){
  const seconds=at-now;
  if(!Number.isFinite(seconds)||seconds<=0)return "Slot reached";
  if(seconds<60)return "In <1m";
  const minutes=Math.ceil(seconds/60),days=Math.floor(minutes/1440),hours=Math.floor(minutes%1440/60),mins=minutes%60;
  return "In "+[days?days+"d":"",hours?hours+"h":"",mins?mins+"m":""].filter(Boolean).join(" ");
}
export function inviteRemaining(expires:number|undefined,now:number){
  if(expires===undefined||!Number.isFinite(expires))return "Expiry unavailable";
  const seconds=expires-now;
  if(seconds<=0)return "Expired";
  const m=Math.max(1,Math.ceil(seconds/60)),h=Math.floor(m/60),rest=m%60;
  return "Expires in "+[h?h+"h":"",rest?rest+"m":""].filter(Boolean).join(" ");
}
