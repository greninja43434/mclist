const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const forge = require('node-forge');
const net = require('net');
const fs = require('fs');
const path = require('path');
const https = require('https');

const app = express();

// ── FIX 1: Use process.env.PORT so Render (and Railway) can inject their port
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'mc-serverlist-secret-change-in-prod';

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ── FIX 2: Always ensure the data directory exists before reading/writing
const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

// ─── Data helpers ─────────────────────────────────────────────────────────────

function readJSON(file) {
  const fp = path.join(DATA_DIR, file);
  if (!fs.existsSync(fp)) {
    fs.writeFileSync(fp, '[]', 'utf8');
    return [];
  }
  try { return JSON.parse(fs.readFileSync(fp, 'utf8')); }
  catch { return []; }
}

function writeJSON(file, data) {
  fs.writeFileSync(path.join(DATA_DIR, file), JSON.stringify(data, null, 2), 'utf8');
}

// ─── Auth middleware ───────────────────────────────────────────────────────────

function authMiddleware(req, res, next) {
  const header = req.headers.authorization;
  if (!header) return res.status(401).json({ error: 'No token provided' });
  const token = header.split(' ')[1];
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
}

// ─── Auth routes ──────────────────────────────────────────────────────────────

app.post('/api/register', async (req, res) => {
  const { username, email, password } = req.body;
  if (!username || !email || !password)
    return res.status(400).json({ error: 'All fields required' });

  const users = readJSON('users.json');
  if (users.find(u => u.email === email))
    return res.status(409).json({ error: 'Email already registered' });
  if (users.find(u => u.username.toLowerCase() === username.toLowerCase()))
    return res.status(409).json({ error: 'Username taken' });

  const hashed = await bcrypt.hash(password, 10);
  const user = { id: uuidv4(), username, email, password: hashed, createdAt: Date.now() };
  users.push(user);
  writeJSON('users.json', users);

  const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '7d' });
  res.json({ token, username: user.username, id: user.id });
});

app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;
  const users = readJSON('users.json');
  const user = users.find(u => u.email === email);
  if (!user) return res.status(401).json({ error: 'Invalid credentials' });

  const valid = await bcrypt.compare(password, user.password);
  if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

  const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '7d' });
  res.json({ token, username: user.username, id: user.id });
});

// ─── Server routes ─────────────────────────────────────────────────────────────

app.get('/api/servers', (req, res) => {
  const servers = readJSON('servers.json');
  const votes = readJSON('votes.json');

  const enriched = servers
    .filter(s => s.approved !== false)
    .map(s => {
      const serverVotes = votes.filter(v => v.serverId === s.id);
      const now = new Date();
      const thisMonth = serverVotes.filter(v => {
        const d = new Date(v.timestamp);
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      }).length;
      return { ...s, votifier: s.votifier ? { enabled: true } : null, totalVotes: serverVotes.length, monthlyVotes: thisMonth };
    })
    .sort((a, b) => b.monthlyVotes - a.monthlyVotes || b.totalVotes - a.totalVotes);

  res.json(enriched);
});

app.get('/api/servers/:id', (req, res) => {
  const servers = readJSON('servers.json');
  const votes = readJSON('votes.json');
  const server = servers.find(s => s.id === req.params.id);
  if (!server) return res.status(404).json({ error: 'Server not found' });

  const serverVotes = votes.filter(v => v.serverId === server.id);
  const now = new Date();
  const thisMonth = serverVotes.filter(v => {
    const d = new Date(v.timestamp);
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  }).length;

  const safe = { ...server, votifier: server.votifier ? { enabled: true } : null };
  res.json({ ...safe, totalVotes: serverVotes.length, monthlyVotes: thisMonth });
});

app.post('/api/servers', authMiddleware, (req, res) => {
  const { name, host, port, description, website, discord, tags, votifier } = req.body;
  if (!name || !host) return res.status(400).json({ error: 'Name and host required' });

  const servers = readJSON('servers.json');
  const server = {
    id: uuidv4(),
    ownerId: req.user.id,
    ownerName: req.user.username,
    name: name.trim(),
    host: host.trim().toLowerCase(),
    port: parseInt(port) || 25565,
    description: description || '',
    website: website || '',
    discord: discord || '',
    tags: tags || [],
    votifier: votifier || null,
    createdAt: Date.now(),
    approved: true
  };

  servers.push(server);
  writeJSON('servers.json', servers);
  res.json({ ...server, votifier: server.votifier ? { enabled: true } : null });
});

app.put('/api/servers/:id', authMiddleware, (req, res) => {
  const servers = readJSON('servers.json');
  const idx = servers.findIndex(s => s.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Server not found' });
  if (servers[idx].ownerId !== req.user.id)
    return res.status(403).json({ error: 'Not your server' });

  const { name, host, port, description, website, discord, tags, votifier } = req.body;
  servers[idx] = {
    ...servers[idx],
    name: name || servers[idx].name,
    host: host || servers[idx].host,
    port: parseInt(port) || servers[idx].port,
    description: description ?? servers[idx].description,
    website: website ?? servers[idx].website,
    discord: discord ?? servers[idx].discord,
    tags: tags || servers[idx].tags,
    votifier: votifier !== undefined ? votifier : servers[idx].votifier,
    updatedAt: Date.now()
  };

  writeJSON('servers.json', servers);
  const safe = { ...servers[idx], votifier: servers[idx].votifier ? { enabled: true } : null };
  res.json(safe);
});

app.delete('/api/servers/:id', authMiddleware, (req, res) => {
  const servers = readJSON('servers.json');
  const idx = servers.findIndex(s => s.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  if (servers[idx].ownerId !== req.user.id)
    return res.status(403).json({ error: 'Not your server' });

  servers.splice(idx, 1);
  writeJSON('servers.json', servers);
  res.json({ success: true });
});

app.get('/api/my-servers', authMiddleware, (req, res) => {
  const servers = readJSON('servers.json');
  const votes = readJSON('votes.json');
  const mine = servers
    .filter(s => s.ownerId === req.user.id)
    .map(s => {
      const sv = votes.filter(v => v.serverId === s.id);
      return { ...s, totalVotes: sv.length };
    });
  res.json(mine);
});

// ─── Minecraft status proxy ────────────────────────────────────────────────────

app.get('/api/status/:host/:port', async (req, res) => {
  const { host, port } = req.params;
  try {
    const data = await fetchMcStatus(host, port || '25565');
    res.json(data);
  } catch (e) {
    res.status(503).json({ online: false, error: e.message });
  }
});

function fetchMcStatus(host, port) {
  return new Promise((resolve, reject) => {
    const url = `https://api.mcsrvstat.us/3/${host}:${port}`;
    https.get(url, { timeout: 8000 }, (response) => {
      let body = '';
      response.on('data', chunk => body += chunk);
      response.on('end', () => {
        try { resolve(JSON.parse(body)); }
        catch { reject(new Error('Invalid response')); }
      });
    }).on('error', reject).on('timeout', () => reject(new Error('Timeout')));
  });
}

// ─── Voting routes ─────────────────────────────────────────────────────────────

app.post('/api/vote/:serverId', authMiddleware, async (req, res) => {
  const { serverId } = req.params;
  const servers = readJSON('servers.json');
  const server = servers.find(s => s.id === serverId);
  if (!server) return res.status(404).json({ error: 'Server not found' });

  const votes = readJSON('votes.json');
  const lastVote = votes.find(v => v.serverId === serverId && v.userId === req.user.id);
  if (lastVote) {
    const elapsed = Date.now() - lastVote.timestamp;
    const remaining = 24 * 60 * 60 * 1000 - elapsed;
    if (remaining > 0) {
      const hrs = Math.ceil(remaining / (60 * 60 * 1000));
      return res.status(429).json({ error: `You can vote again in ${hrs} hour(s)` });
    }
    const idx = votes.findIndex(v => v.serverId === serverId && v.userId === req.user.id);
    votes.splice(idx, 1);
  }

  let votifierResult = { sent: false, message: 'No Votifier configured' };
  if (server.votifier && server.votifier.host && server.votifier.port && server.votifier.publicKey) {
    try {
      if (server.votifier.type === 'nuvotifier') {
        await sendNuVotifierVote(server.votifier, req.user.username);
      } else {
        await sendClassicVotifierVote(server.votifier, req.user.username);
      }
      votifierResult = { sent: true, message: 'Vote sent to server!' };
    } catch (e) {
      votifierResult = { sent: false, message: `Votifier error: ${e.message}` };
    }
  }

  votes.push({
    id: uuidv4(),
    serverId,
    userId: req.user.id,
    username: req.user.username,
    timestamp: Date.now(),
    votifierSent: votifierResult.sent
  });
  writeJSON('votes.json', votes);

  const serverVotes = votes.filter(v => v.serverId === serverId);
  res.json({ success: true, totalVotes: serverVotes.length, votifier: votifierResult });
});

app.get('/api/vote-status/:serverId', authMiddleware, (req, res) => {
  const votes = readJSON('votes.json');
  const lastVote = votes.find(v => v.serverId === req.params.serverId && v.userId === req.user.id);
  if (!lastVote) return res.json({ canVote: true });

  const elapsed = Date.now() - lastVote.timestamp;
  const remaining = 24 * 60 * 60 * 1000 - elapsed;
  if (remaining <= 0) return res.json({ canVote: true });

  const hrs = Math.floor(remaining / (60 * 60 * 1000));
  const mins = Math.floor((remaining % (60 * 60 * 1000)) / (60 * 1000));
  res.json({ canVote: false, hoursLeft: hrs, minutesLeft: mins });
});

// ─── Votifier ──────────────────────────────────────────────────────────────────

function sendClassicVotifierVote(cfg, username) {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    const timeout = setTimeout(() => { socket.destroy(); reject(new Error('Connection timeout')); }, 10000);

    socket.connect(parseInt(cfg.port), cfg.host, () => {});

    socket.once('data', (data) => {
      try {
        const handshake = data.toString('utf8');
        if (!handshake.startsWith('VOTIFIER')) {
          clearTimeout(timeout); socket.destroy();
          return reject(new Error('Not a Votifier server'));
        }

        const payload = `VOTE\ncraftlist\n${username}\n127.0.0.1\n${Date.now()}\n`;
        let keyPem = cfg.publicKey.trim();
        if (!keyPem.includes('-----BEGIN')) {
          keyPem = `-----BEGIN PUBLIC KEY-----\n${keyPem.match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----`;
        }

        const publicKey = forge.pki.publicKeyFromPem(keyPem);
        const encrypted = publicKey.encrypt(payload, 'RSAES-PKCS1-V1_5');
        const encryptedBytes = Buffer.from(encrypted, 'binary');

        socket.write(encryptedBytes, () => { clearTimeout(timeout); socket.destroy(); resolve(); });
      } catch (e) { clearTimeout(timeout); socket.destroy(); reject(e); }
    });

    socket.on('error', (e) => { clearTimeout(timeout); reject(e); });
  });
}

function sendNuVotifierVote(cfg, username) {
  return new Promise((resolve, reject) => {
    const crypto = require('crypto');
    const socket = new net.Socket();
    const timeout = setTimeout(() => { socket.destroy(); reject(new Error('Connection timeout')); }, 10000);

    socket.connect(parseInt(cfg.port), cfg.host, () => {});

    let handshakeDone = false;
    socket.on('data', (data) => {
      if (handshakeDone) return;
      handshakeDone = true;
      try {
        const handshake = JSON.parse(data.toString('utf8'));
        if (!handshake.challenge) {
          clearTimeout(timeout); socket.destroy();
          return reject(new Error('No challenge in handshake'));
        }

        const vote = {
          username,
          serviceName: 'craftlist',
          address: '127.0.0.1',
          timestamp: Date.now().toString(),
          challenge: handshake.challenge
        };

        const payload = JSON.stringify(vote);
        const hmac = crypto.createHmac('sha256', cfg.publicKey.trim()).update(payload).digest('hex');
        const message = JSON.stringify({ payload, signature: hmac }) + '\n';

        socket.write(message, () => { clearTimeout(timeout); socket.destroy(); resolve(); });
      } catch (e) { clearTimeout(timeout); socket.destroy(); reject(e); }
    });

    socket.on('error', (e) => { clearTimeout(timeout); reject(e); });
  });
}

// ─── Test Votifier ─────────────────────────────────────────────────────────────

app.post('/api/test-votifier/:serverId', authMiddleware, async (req, res) => {
  const servers = readJSON('servers.json');
  const server = servers.find(s => s.id === req.params.serverId && s.ownerId === req.user.id);
  if (!server) return res.status(404).json({ error: 'Server not found' });
  if (!server.votifier) return res.status(400).json({ error: 'No Votifier configured' });

  try {
    if (server.votifier.type === 'nuvotifier') {
      await sendNuVotifierVote(server.votifier, '_TestVote_');
    } else {
      await sendClassicVotifierVote(server.votifier, '_TestVote_');
    }
    res.json({ success: true, message: 'Test vote sent successfully!' });
  } catch (e) {
    res.json({ success: false, message: e.message });
  }
});

// ─── Vote redirect (in-game link) ──────────────────────────────────────────────

app.get('/vote/:serverId', (req, res) => {
  const { serverId } = req.params;
  const { player } = req.query;
  res.redirect(`/#vote/${serverId}${player ? '?player=' + encodeURIComponent(player) : ''}`);
});

// ─── Start ─────────────────────────────────────────────────────────────────────

app.listen(PORT, '0.0.0.0', () => {
  console.log(`CraftList running on port ${PORT}`);
});
