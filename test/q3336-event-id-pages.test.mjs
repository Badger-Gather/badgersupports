import test from "node:test";
import assert from "node:assert/strict";
import { applyChange, emptyStructure } from "../src/shared/structure.mjs";

test("Q-3336: generated event ids cannot collide with an existing ordinary page's composed id", () => {
  const doc = emptyStructure();
  // ordinary page pg-spring-hub-open-house already exists; a new event titled to slug to that must get -2
  const ctx = { pages: [{ id: "pg-spring-hub-open-house", path: "/spring/" }], hubEvents: [], places: {}, media: new Set(["m-oh-sticky-wall","m-paint-hand"]), site:{name:"S",description:"D"}, authored:new Set(), redirected:()=>false };
  const ev = { schema:"bss.hubevent/1", hidden:false, order:2, title:"Spring Hub Open House", description:"Fictional.", label:"", lead:"", body:["Para."], details:[], photos:["m-oh-sticky-wall"], primary:null, links:[], peopleTitle:"", people:[], highlights:null, programme:null, gallery:[], place:null, directionsTitle:"" };
  const out = applyChange(doc, { action:"event", events:[ev] }, ctx);
  assert.notEqual(out.event, "spring-hub-open-house");
  assert.equal(out.event, "spring-hub-open-house-2");
});
