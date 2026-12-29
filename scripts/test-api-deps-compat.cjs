'use strict';
// Real-package compatibility checks for the patched Express / Multer / sharp stack.
// These load the installed modules (no stubs) and exercise the same APIs server.js uses.
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const { AddressInfo } = require('node:net');

const apiRoot = require('node:path').join(__dirname, '../api');
const express = require(require.resolve('express', { paths: [apiRoot] }));
const multer = require(require.resolve('multer', { paths: [apiRoot] }));
const sharp = require(require.resolve('sharp', { paths: [apiRoot] }));
const qs = require(require.resolve('qs', { paths: [apiRoot] }));
const nodemailer = require(require.resolve('nodemailer', { paths: [apiRoot] }));
const addressparser = require(require.resolve('nodemailer/lib/addressparser', { paths: [apiRoot] }));

function listen(app) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
    server.on('error', reject);
  });
}

function request(server, { method = 'GET', path = '/', headers = {}, body } = {}) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method, path, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks)
      }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function multipart(fields, file) {
  const boundary = '----nadepscompat' + Date.now();
  const chunks = [];
  for (const [name, value] of Object.entries(fields || {})) {
    chunks.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
    ));
  }
  if (file) {
    chunks.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\nContent-Type: ${file.mime}\r\n\r\n`
    ));
    chunks.push(file.buffer);
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    body: Buffer.concat(chunks),
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` }
  };
}

process.on('uncaughtException', err => {
  console.error('uncaughtException during compat test:', err);
  process.exit(1);
});

(async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  function installedVersion(name) {
    // sharp 0.35 does not export ./package.json, so read the installed manifest from disk.
    return JSON.parse(fs.readFileSync(path.join(apiRoot, 'node_modules', name, 'package.json'), 'utf8')).version;
  }
  const versions = {
    express: installedVersion('express'),
    multer: installedVersion('multer'),
    sharp: installedVersion('sharp'),
    bodyParser: installedVersion('body-parser'),
    proxyAddr: installedVersion('proxy-addr'),
    qs: installedVersion('qs'),
    semver: installedVersion('semver'),
    nodemailer: installedVersion('nodemailer')
  };

  assert.equal(versions.multer.split('.')[0], '2', 'multer must be 2.x');
  assert.ok(versions.multer >= '2.5.0', `multer ${versions.multer} < 2.5.0`);
  assert.ok(versions.sharp >= '0.35.6', `sharp ${versions.sharp} < 0.35.6`);
  assert.ok(versions.bodyParser >= '1.20.9', `body-parser ${versions.bodyParser} < 1.20.9`);
  assert.ok(versions.proxyAddr >= '2.0.8', `proxy-addr ${versions.proxyAddr} < 2.0.8`);
  assert.ok(versions.qs >= '6.16.1', `qs ${versions.qs} < 6.16.1`);
  assert.ok(versions.semver >= '7.8.6', `semver ${versions.semver} < 7.8.6`);
  assert.equal(versions.express.split('.')[0], '4', 'stay on Express 4');
  assert.ok(versions.nodemailer >= '11.4.1', `nodemailer ${versions.nodemailer} < 11.4.1`);

  // qs.parse is what Express 4 uses for req.query. Nested keys and arrays must still parse.
  const parsed = qs.parse('handle=abc&tag[]=one&tag[]=two');
  assert.equal(parsed.handle, 'abc');
  assert.deepEqual(parsed.tag, ['one', 'two']);
  // 6.16.1: stringify comma arrays must not throw on a non-callable own toString.
  assert.doesNotThrow(() => qs.stringify({ a: [{ toString: 'x' }] }, { arrayFormat: 'comma' }));

  const png = await sharp({
    create: { width: 32, height: 24, channels: 3, background: { r: 20, g: 40, b: 80 } }
  }).png().toBuffer();

  // Same pipelines as POST /api/users/me/avatar and DOM cover processing.
  const avatar = await sharp(png)
    .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer();
  const avatarMeta = await sharp(avatar).metadata();
  assert.equal(avatarMeta.format, 'jpeg');
  assert.equal(avatarMeta.width, 32);
  assert.equal(avatarMeta.height, 24);

  const cover = await sharp(png, { limitInputPixels: 24000000 })
    .rotate()
    .resize({ width: 1200, height: 450, fit: 'cover' })
    .jpeg({ quality: 80 })
    .toBuffer();
  const coverMeta = await sharp(cover).metadata();
  assert.equal(coverMeta.format, 'jpeg');
  assert.equal(coverMeta.width, 1200);
  assert.equal(coverMeta.height, 450);

  await assert.rejects(
    () => sharp(png, { limitInputPixels: 10 }).resize(8, 8).toBuffer(),
    /pixel limit/i
  );

  const app = express();
  app.use(express.json({ limit: '25mb' }));
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 64 }
  });
  app.post('/json', (req, res) => res.json({ ok: true, keys: Object.keys(req.body || {}) }));
  app.post('/upload', upload.single('file'), (req, res) => {
    if (!req.file || !Buffer.isBuffer(req.file.buffer)) {
      return res.status(400).json({ error: 'file required' });
    }
    res.json({
      fieldname: req.file.fieldname,
      originalname: req.file.originalname,
      mimetype: req.file.mimetype,
      size: req.file.size,
      bufferLength: req.file.buffer.length,
      note: req.body.note || null
    });
  });
  app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({ error: err.message, code: err.code, field: err.field || undefined });
    }
    res.status(err.status || err.statusCode || 500).json({ error: err.message });
  });

  const server = await listen(app);
  try {
    const json = await request(server, {
      method: 'POST',
      path: '/json',
      headers: { 'Content-Type': 'application/json' },
      body: Buffer.from(JSON.stringify({ hello: 'world' }))
    });
    assert.equal(json.status, 200);
    assert.deepEqual(JSON.parse(json.body.toString()), { ok: true, keys: ['hello'] });

    // GHSA-27r3-jxmh-p828: gzip body plus trailing bytes must not crash the process.
    // Patched body-parser 1.20.9 rejects the trailing decoder error as HTTP 400.
    const gz = Buffer.concat([zlib.gzipSync(Buffer.from(JSON.stringify({ hello: 'gzip' }))), Buffer.from('TRAIL')]);
    const gzipped = await request(server, {
      method: 'POST',
      path: '/json',
      headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
      body: gz
    });
    assert.equal(gzipped.status, 400, `gzip trailing bytes status ${gzipped.status}`);
    const stillUp = await request(server, {
      method: 'POST',
      path: '/json',
      headers: { 'Content-Type': 'application/json' },
      body: Buffer.from(JSON.stringify({ after: true }))
    });
    assert.equal(stillUp.status, 200);

    const small = multipart({ note: 'keep-me' }, {
      field: 'file',
      filename: 'note.txt',
      mime: 'text/plain',
      buffer: Buffer.from('hello-multer')
    });
    const uploaded = await request(server, {
      method: 'POST',
      path: '/upload',
      headers: { ...small.headers, 'Content-Length': small.body.length },
      body: small.body
    });
    assert.equal(uploaded.status, 200, uploaded.body.toString());
    const uploadedJson = JSON.parse(uploaded.body.toString());
    assert.equal(uploadedJson.fieldname, 'file');
    assert.equal(uploadedJson.originalname, 'note.txt');
    assert.equal(uploadedJson.mimetype, 'text/plain');
    assert.equal(uploadedJson.size, 12);
    assert.equal(uploadedJson.bufferLength, 12);
    assert.equal(uploadedJson.note, 'keep-me');

    const exact = multipart({}, {
      field: 'file',
      filename: 'exact.bin',
      mime: 'application/octet-stream',
      buffer: Buffer.alloc(64, 7)
    });
    const exactRes = await request(server, {
      method: 'POST',
      path: '/upload',
      headers: { ...exact.headers, 'Content-Length': exact.body.length },
      body: exact.body
    });
    assert.equal(exactRes.status, 200, 'multer 2.3+ accepts a file whose size equals limits.fileSize');

    const tooBig = multipart({}, {
      field: 'file',
      filename: 'big.bin',
      mime: 'application/octet-stream',
      buffer: Buffer.alloc(65, 1)
    });
    const tooBigRes = await request(server, {
      method: 'POST',
      path: '/upload',
      headers: { ...tooBig.headers, 'Content-Length': tooBig.body.length },
      body: tooBig.body
    });
    assert.equal(tooBigRes.status, 413);
    const tooBigJson = JSON.parse(tooBigRes.body.toString());
    assert.equal(tooBigJson.code, 'LIMIT_FILE_SIZE');
    assert.equal(tooBigJson.error, 'File too large');

    const unexpected = multipart({}, {
      field: 'other',
      filename: 'x.bin',
      mime: 'application/octet-stream',
      buffer: Buffer.from('x')
    });
    const unexpectedRes = await request(server, {
      method: 'POST',
      path: '/upload',
      headers: { ...unexpected.headers, 'Content-Length': unexpected.body.length },
      body: unexpected.body
    });
    assert.equal(unexpectedRes.status, 400);
    const unexpectedJson = JSON.parse(unexpectedRes.body.toString());
    assert.equal(unexpectedJson.code, 'LIMIT_UNEXPECTED_FILE');
    assert.equal(unexpectedJson.error, 'Unexpected file field');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }

  // Same transporter shape as api/server.js: host/port/secure/auth, reused for every send.
  const smtp = nodemailer.createTransport({
    host: 'mail.privateemail.com',
    port: 465,
    secure: true,
    auth: { user: 'user', pass: 'pass' }
  });
  assert.equal(smtp.transporter.name, 'SMTP');

  // Official test transport: streamTransport returns a compiled message and real envelope errors.
  const mailer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
  assert.equal(await mailer.verify(), false);

  const sent = await mailer.sendMail({
    from: 'NeuroAttention Lab <info@neuroattention.org>',
    to: 'user@example.invalid',
    subject: 'Hello',
    html: '<p>Hi</p>'
  });
  assert.ok(sent.messageId);
  assert.deepEqual(sent.envelope, { from: 'info@neuroattention.org', to: ['user@example.invalid'] });
  assert.ok(Buffer.isBuffer(sent.message));
  assert.match(sent.message.toString(), /Subject: Hello/);

  await new Promise((resolve, reject) => {
    mailer.sendMail({
      from: 'NeuroAttention Lab <info@neuroattention.org>',
      to: 'callback@example.invalid',
      subject: 'Callback',
      text: 'ok'
    }, (err, info) => {
      try {
        assert.equal(err, null);
        assert.ok(info.messageId);
        resolve();
      } catch (e) { reject(e); }
    });
  });

  await assert.rejects(
    () => mailer.sendMail({
      from: 'NeuroAttention Lab <info@neuroattention.org>',
      to: 'jane@example.com Jane',
      subject: 'x',
      text: 'x'
    }),
    err => err.code === 'EENVELOPE' && /none of the recipients is a valid address/.test(err.message)
  );
  await assert.rejects(
    () => mailer.sendMail({
      from: 'not-an-address',
      to: 'user@example.invalid',
      subject: 'x',
      text: 'x'
    }),
    err => err.code === 'EENVELOPE' && /Invalid sender/.test(err.message)
  );
  await assert.rejects(
    () => mailer.sendMail({
      from: 'a@example.com',
      to: ['a1@example.com', 'a2@example.com'],
      maxRecipients: 1,
      subject: 'x',
      text: 'x'
    }),
    err => err.code === 'EMAXRECIPIENTS'
  );

  const mixed = await mailer.sendMail({
    from: 'a@example.com',
    to: ['ok@example.com', 'bad Jane'],
    subject: 'x',
    text: 'x'
  });
  assert.deepEqual(mixed.rejected, ['bad Jane']);
  assert.match(mixed.rejectedErrors[0].message, /Invalid recipient "bad Jane"/);

  // GHSA-ppgq-hq5v-jvjg: an unclosed comment must not become a mailbox at attacker.net.
  const poisoned = addressparser('<a@attacker.net(@company.com');
  assert.equal(poisoned[0].address, '');
  await assert.rejects(
    () => mailer.sendMail({
      from: 'a@example.com',
      to: '<a@attacker.net(@company.com',
      subject: 'x',
      text: 'x'
    }),
    err => err.code === 'EENVELOPE'
  );

  await assert.rejects(
    () => nodemailer.createTransport({
      streamTransport: true,
      buffer: true,
      disableFileAccess: true
    }).sendMail({
      from: 'a@example.com',
      to: 'b@example.com',
      subject: 'x',
      text: 'x',
      attachments: [{ path: '/etc/hosts' }]
    }),
    err => err.code === 'EFILEACCESS'
  );

  // GHSA-7pv9-32cg-2c45: a connection URL cannot select the sendmail transport.
  const urlTransport = nodemailer.createTransport('smtp://127.0.0.1:2525/?sendmail=true&path=/bin/echo');
  assert.equal(urlTransport.transporter.name, 'SMTP');
  assert.equal(urlTransport.options.sendmail, undefined);
  assert.equal(urlTransport.options.path, undefined);

  console.log('API_DEPS_COMPAT_PASS', JSON.stringify(versions));
})().catch(err => {
  console.error(err);
  process.exit(1);
});
