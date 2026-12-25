import test from "node:test"
import assert from "node:assert/strict"
import {instance} from "./support.mjs"

test("catalog summary omits long provider profile fields and detail endpoint restores them",async t=>{
  const {app}=await instance(t,"demo","catalog_summary")
  const summary=await app.inject("/api/v1/catalog/summary")
  assert.equal(summary.statusCode,200)
  assert.equal(summary.headers["cache-control"],"public, max-age=30, stale-while-revalidate=300")
  const index=summary.json()
  assert.ok(index.services.length>0)
  const site=index.services[0]
  for(const field of ["intro","notice","contacts","announcements"])assert.equal(Object.hasOwn(site,field),false,field)
  assert.ok(site.groups.length>0)
  for(const group of site.groups){
    assert.equal(Object.hasOwn(group,"modelIds"),false)
    assert.ok(Array.isArray(group.modelRefs))
    assert.ok(group.modelRefs.every(index=>Number.isInteger(index)&&index>=0))
  }
  assert.deepEqual(index.measurements,[])
  const unchanged=await app.inject({url:"/api/v1/catalog/summary",headers:{"if-none-match":summary.headers.etag}})
  assert.equal(unchanged.statusCode,304)

  const detail=await app.inject("/api/v1/catalog/services/"+encodeURIComponent(site.id))
  assert.equal(detail.statusCode,200)
  const full=detail.json()
  assert.equal(full.id,site.id)
  assert.equal(typeof full.intro,"string")
  assert.equal(typeof full.notice,"string")
  assert.ok(full.groups[0].modelIds?.length)
  assert.equal(detail.headers["cache-control"],"public, max-age=60, stale-while-revalidate=300")
  const detailUnchanged=await app.inject({url:"/api/v1/catalog/services/"+encodeURIComponent(site.id),headers:{"if-none-match":detail.headers.etag}})
  assert.equal(detailUnchanged.statusCode,304)

  const measurements=await app.inject("/api/v1/catalog/measurements")
  assert.equal(measurements.statusCode,200)
  assert.ok(Array.isArray(measurements.json().measurements))
  const measurementsUnchanged=await app.inject({url:"/api/v1/catalog/measurements",headers:{"if-none-match":measurements.headers.etag}})
  assert.equal(measurementsUnchanged.statusCode,304)
})

test("catalog detail rejects unknown or malformed service ids",async t=>{
  const {app}=await instance(t,"live","catalog_summary_invalid")
  assert.equal((await app.inject("/api/v1/catalog/services/not%20valid")).statusCode,404)
  assert.equal((await app.inject("/api/v1/catalog/services/missing")).statusCode,404)
})
