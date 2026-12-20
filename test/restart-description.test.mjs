import test from "node:test";
import assert from "node:assert/strict";
import {restartIntent} from "../dist/restart.js";

test("describing on-request reboot reports the installed feature without restarting",()=>{
  const description="that allows you to reboot yourself when I ask you to";
  assert.equal(restartIntent(description),"installed");
  assert.equal(restartIntent("Add a feature "+description+"."),"installed");
  assert.equal(restartIntent("that allows you to reboot Windows when I ask you to"),undefined);
  assert.equal(restartIntent("Reboot yourself when I ask you to"),undefined);
  assert.equal(restartIntent("Please reboot yourself now."),"restart");
});
