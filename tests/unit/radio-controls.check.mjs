import assert from "node:assert/strict";
let total=0;
function test(name,fn){fn(); total++; console.log("PASS",name);}
const expect=actual=>({toBe:expected=>assert.strictEqual(actual,expected),toEqual:expected=>assert.deepStrictEqual(actual,expected),toBeUndefined:()=>assert.strictEqual(actual,undefined)});
import {frequency,dialRotation,wrapIndex,turnDelta,polar,detents} from "../../frontend/radio-controls.ts";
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
console.log(total+" control checks passed");
