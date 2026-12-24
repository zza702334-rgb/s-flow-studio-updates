'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const server = require('../src/core/serverUpscale');

test('normalizeEndpoint: sahi address qabool, ghalat reject', () => {
  assert.equal(server.normalizeEndpoint('https://ai.example.com/'), 'https://ai.example.com');
  assert.equal(server.normalizeEndpoint(' http://localhost:8080 '), 'http://localhost:8080');
  assert.equal(server.normalizeEndpoint(''), null);
  assert.equal(server.normalizeEndpoint('ai.example.com'), null);
  assert.equal(server.normalizeEndpoint('ftp://x.com'), null);
});

test('jobUrls + parseJobStatus + serverProgress contract', () => {
  const urls = server.jobUrls('https://ai.example.com/', 'job 1');
  assert.equal(urls.create, 'https://ai.example.com/jobs');
  assert.equal(urls.status, 'https://ai.example.com/jobs/job%201');
  assert.equal(urls.result, 'https://ai.example.com/jobs/job%201/result');
  assert.deepEqual(
    server.parseJobStatus('{"id":"j1","status":"running","stage":"ai","stage_message":"AI chal raha hai","progress":50,"target":"2K","error":null,"result_ready":false}'),
    { id: 'j1', status: 'running', stage: 'ai', stageMessage: 'AI chal raha hai', progress: 50, target: '2K', error: null, resultReady: false },
  );
  assert.equal(server.parseJobStatus('{"status":"ajeeb"}'), null);
  assert.equal(server.serverProgress('queued'), 16);
  assert.equal(server.serverProgress('running', 0), 15);
  assert.equal(server.serverProgress('running', 100), 90);
  assert.equal(server.serverProgress('done'), 90);
});

test('server error messages Roman Urdu', () => {
  assert.match(server.serverErrorMessage(null, 401), /API key/);
  assert.match(server.serverErrorMessage(null, 500), /Server par masla/);
  assert.match(server.serverErrorMessage({ code: 'ECONNREFUSED' }), /connection nahi/);
  assert.match(server.NO_SERVER_MESSAGE, /Abhi AI server tayyar nahi/);
});

test('client: upload -> status -> download (local mock, asal server nahi)', async () => {
  const seen = { auth: null, bodyBytes: 0, body: '' };
  const srv = http.createServer((req, res) => {
    seen.auth = req.headers.authorization;
    if (req.method === 'POST' && req.url === '/jobs') {
      req.on('data', (c) => { seen.bodyBytes += c.length; seen.body += c.toString('latin1'); });
      req.on('end', () => {
        res.writeHead(202, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'job-9', status: 'queued' }));
      });
    } else if (req.url === '/jobs/job-9') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'job-9', status: 'done', progress: 100 }));
    } else if (req.url === '/jobs/job-9/result') {
      const data = Buffer.from('FAKE-2K-VIDEO');
      res.writeHead(200, { 'Content-Length': data.length });
      res.end(data);
    } else {
      res.writeHead(404); res.end();
    }
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const endpoint = `http://127.0.0.1:${srv.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sflow-server-'));
  const input = path.join(dir, 'in.mp4');
  const output = path.join(dir, 'in_2K.mp4');
  fs.writeFileSync(input, Buffer.alloc(10000, 7));
  try {
    const percents = [];
    const { id } = await server.uploadVideo({
      endpoint, apiKey: 'test-key', filePath: input, target: '4K',
      onProgress: (p) => percents.push(p),
    });
    assert.equal(id, 'job-9');
    assert.equal(seen.auth, 'Bearer test-key');
    assert.ok(seen.bodyBytes > 10000);
    assert.match(seen.body, /name="video"; filename="in\.mp4"/);
    assert.match(seen.body, /name="target"\r\n\r\n4K/);
    assert.equal(percents[percents.length - 1], 15);

    const raw = await server.requestJson(server.jobUrls(endpoint, id).status, { apiKey: 'test-key' });
    assert.equal(server.parseJobStatus(raw).status, 'done');

    const dlPercents = [];
    await server.downloadResult({
      endpoint, apiKey: 'test-key', jobId: id, outputPath: output,
      onProgress: (p) => dlPercents.push(p),
    });
    assert.equal(fs.readFileSync(output, 'utf8'), 'FAKE-2K-VIDEO');
    assert.equal(dlPercents[dlPercents.length - 1], 100);
  } finally {
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('classifyServerError: limit/quota/429/503/network fallback, token/video fatal', () => {
  assert.equal(server.classifyServerError({ httpStatus: 429 }), 'fallback');
  assert.equal(server.classifyServerError({ httpStatus: 503 }), 'fallback');
  assert.equal(server.classifyServerError({ detail: 'Monthly quota khatam ho gaya' }), 'fallback');
  assert.equal(server.classifyServerError({ detail: 'credit limit reached' }), 'fallback');
  assert.equal(server.classifyServerError({ code: 'ECONNREFUSED' }), 'fallback');
  assert.equal(server.classifyServerError({ httpStatus: 401 }), 'fatal');
  assert.equal(server.classifyServerError({ httpStatus: 413 }), 'fatal');
  assert.equal(server.classifyServerError({ httpStatus: 400 }), 'fatal');
});

test('runWithFallback: tartib se try, limit par agla, loop kabhi nahi', async () => {
  const servers = [
    { name: 'Modal', endpoint: 'https://a.example.com' },
    { name: 'Dusra', endpoint: 'https://b.example.com' },
    { name: 'Teesra', endpoint: 'https://c.example.com' },
  ];
  const tried = [];
  const switches = [];
  const result = await server.runWithFallback(servers, async (srv) => {
    tried.push(srv.name);
    if (srv.name !== 'Teesra') {
      const err = new Error('limit');
      err.httpStatus = 429;
      throw err;
    }
    return 'done-' + srv.name;
  }, (next) => switches.push(next.name));
  assert.equal(result, 'done-Teesra');
  assert.deepEqual(tried, ['Modal', 'Dusra', 'Teesra']);
  assert.deepEqual(switches, ['Dusra', 'Teesra']);
});

test('runWithFallback: fatal ghalti par agla server try nahi hota', async () => {
  const tried = [];
  await assert.rejects(
    server.runWithFallback(
      [{ name: 'A', endpoint: 'https://a.example.com' },
       { name: 'B', endpoint: 'https://b.example.com' }],
      async (srv) => {
        tried.push(srv.name);
        const err = new Error('token ghalat');
        err.httpStatus = 401;
        throw err;
      },
    ),
    /token ghalat/,
  );
  assert.deepEqual(tried, ['A']);
});

test('runWithFallback: saare fail hon to aakhri ghalti, har server ek dafa', async () => {
  const tried = [];
  await assert.rejects(
    server.runWithFallback(
      [{ name: 'A', endpoint: 'https://a.example.com' },
       { name: 'B', endpoint: 'https://b.example.com' }],
      async (srv) => {
        tried.push(srv.name);
        const err = new Error('busy-' + srv.name);
        err.httpStatus = 503;
        throw err;
      },
    ),
    /busy-B/,
  );
  assert.deepEqual(tried, ['A', 'B']);
  await assert.rejects(server.runWithFallback([], async () => {}), /server tayyar nahi/);
});
