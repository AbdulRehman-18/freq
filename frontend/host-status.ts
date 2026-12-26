/** Interpret only actual voiced segment metadata. Never expose another
 * member's consent or infer a provider failure from an original-only show. */
type Part={id:string;author:string;name:string;start:number;end:number;captions?:Record<string,string>};
export function hostAvailability(parts:readonly Part[],aiConfigured:boolean|undefined){
  const included=parts.some(p=>p.id.startsWith("host-")&&p.author===""&&p.name==="FREQ."&&Number.isFinite(p.start)&&Number.isFinite(p.end)&&p.end>p.start);
  if(included)return {included,label:"Host included",detail:"This cassette contains a spoken FREQ. host transition alongside the original family voices."};
  const captioned=parts.some(p=>!!p.author&&Object.values(p.captions||{}).some(c=>typeof c==="string"&&!!c.trim()));
  if(aiConfigured===false)return {included,label:"No host · AI off",detail:captioned?"Original voices with available captions, but no spoken host. AI processing is currently off for new recordings.":"Original voices only. AI processing is not configured on this server, so no spoken host is included."};
  if(captioned)return {included,label:"Captions · no host",detail:"This cassette contains available captions, but no spoken host transition. The original voices remain playable. A new broadcast may include host narration when AI consent and successful generation allow it."};
  return {included,label:"No host · originals",detail:"Original voices only. A spoken FREQ. host can appear on a new broadcast when a recording is shared with AI consent and host narration is successfully generated. Existing cassettes do not gain a host automatically."};
}
