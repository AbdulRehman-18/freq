import assert from "node:assert/strict";
let total=0;
function test(name,fn){fn(); total++; console.log("PASS",name);}
const expect=actual=>({toBe:expected=>assert.strictEqual(actual,expected),toEqual:expected=>assert.deepStrictEqual(actual,expected),toBeUndefined:()=>assert.strictEqual(actual,undefined)});
import {frequency,dialRotation,wrapIndex,turnDelta,polar,detents} from "../../frontend/radio-controls.ts";
import {canonicalTimeZone,detectStationTimeZone,supportedTimeZones} from "../../frontend/timezones.ts";
test("limits and wrap",()=>{
  expect(frequency(87)).toBe(88);
  expect(frequency(108.8)).toBe(108);
  expect(frequency(99.94)).toBe(99.9);
  expect(dialRotation(98.3)).toBe(0);
  expect(wrapIndex(-1,3)).toBe(2);
  expect(wrapIndex(3,3)).toBe(0);
});
test("clockwise polar rotation and wrap at +/-180",()=>{
  expect(polar(0,-40,0,0,40)).toBe(0);
  expect(polar(40,0,0,0,40)).toBe(90);
  expect(polar(0,0,0,0,40)).toBeUndefined();
  expect(turnDelta(179,-179)).toBe(2);
  expect(turnDelta(-179,179)).toBe(-2);
  expect(detents(15,25,30)).toEqual({steps:1,remainder:10});
  expect(detents(-20,-15,30)).toEqual({steps:-1,remainder:-5});
});
test("time zone detection is explicit, canonical and safe for missing/invalid device values",()=>{
  expect(detectStationTimeZone(()=>undefined)).toEqual({value:"UTC",automatic:false});
  expect(detectStationTimeZone(()=>{throw Error("Unavailable")})).toEqual({value:"UTC",automatic:false});
  expect(detectStationTimeZone(()=>"Etc/Unknown")).toEqual({value:"UTC",automatic:false});
  expect(detectStationTimeZone(()=>"Asia/Calcutta")).toEqual({value:"Asia/Kolkata",automatic:true});
  expect(detectStationTimeZone(()=>"Europe/London")).toEqual({value:"Europe/London",automatic:true});
  expect(canonicalTimeZone("Etc/UTC")).toBe("UTC");
  expect(canonicalTimeZone("constructor")).toBeUndefined();
  expect(supportedTimeZones.includes("Asia/Kolkata")).toBe(true);
});

import {hostAvailability} from "../../frontend/host-status.ts";
test("host availability uses actual voiced manifest only, not consent inference",()=>{
 const original={id:"drop",author:"member",name:"Mum",start:0,end:2};
 const voiced={id:"host-drop",author:"",name:"FREQ.",start:0,end:1.5};
 expect(hostAvailability([original],false).label).toBe("No host · AI off");
 expect(hostAvailability([original],true).label).toBe("No host · originals");
 expect(hostAvailability([{...voiced,end:0},original],true).included).toBe(false);
 expect(hostAvailability([voiced,{...original,start:1.5,end:3}],false).included).toBe(true);
 expect(hostAvailability([{...original,captions:{"en-IN":"Fictional words"}}],true).label).toBe("Captions · no host");
 expect(hostAvailability([{...original,captions:{"en-IN":"Fictional words"}}],false).detail.includes("available captions")).toBe(true);
});
console.log(total+" control checks passed");
