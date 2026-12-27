// Read resolved Compose JSON on stdin. Never print credentials.
const c=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const a=require("node:assert/strict");
a.equal(c.name,"amadeus-memory-test");
a.equal(c.volumes["memory-data"].name,"amadeus-memory-test_memory-data");
a.equal(c.services.memory.environment.MEMORY_ENV,"test");
