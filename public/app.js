/* ─── State ──────────────────────────────────────────────────────────────── */
const state = {
  user: null,
  token: null,
  servers: [],
  filteredServers: [],
  statusCache: {},
  selectedTags: '',
  editingServerId: null,
  selectedTags_form: []
};

/* ─── Init ───────────────────────────────────────────────────────────────── */
(function init() {
  const saved = localStorage.getItem('mcsl_token');
  const savedUser = localStorage.getItem('mcsl_user');
  if (saved && savedUser) {
    state.token = saved;
    state.user = JSON.parse(savedUser);
    updateNavAuth();
  }

  // Handle hash routing
  window.addEventListener('hashchange', handleHash);
  handleHash();

  loadServers();
})();

function handleHash() {
  const hash = location.hash.replace('#', '');
  if (!hash || hash === 'home') {
    navigate('home');
  } else if (hash.startsWith('vote/')) {
    const serverId = hash.replace('vote/', '').split('?')[0];
    const params = new URLSearchParams(hash.includes('?') ? hash.split('?')[1] : '');
    navigate('home');
    setTimeout(() => openVoteModal(serverId, params.get('player')), 300);
  } else if (hash.startsWith('server/')) {
    const serverId = hash.replace('server/', '');
    navigate('server-detail');
    loadServerDetail(serverId);
  }
}

/* ─── Navigation ─────────────────────────────────────────────────────────── */
function navigate(page) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  const el = document.getElementById(`page-${page}`);
  if (el) el.classList.add('active');
  window.scrollTo(0, 0);

  if (page === 'add-server') {
    if (!state.user) { openModal('loginModal'); return; }
    resetAddServerForm();
  }
  if (page === 'my-servers') {
    if (!state.user) { openModal('loginModal'); return; }
    loadMyServers();
  }
}

/* ─── API helper ─────────────────────────────────────────────────────────── */
async function api(method, path, body) {
  const opts = {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {})
    }
  };
  if (body) opts.body = JSON.stringify(body);
  const r = await fetch(path, opts);
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Request failed');
  return data;
}

/* ─── Auth ───────────────────────────────────────────────────────────────── */
async function doLogin(e) {
  e.preventDefault();
  const email = document.getElementById('loginEmail').value;
  const password = document.getElementById('loginPassword').value;
  const errEl = document.getElementById('loginError');
  errEl.textContent = '';
  try {
    const data = await api('POST', '/api/login', { email, password });
    setAuth(data);
    closeModal('loginModal');
    showToast('Welcome back, ' + data.username + '!', 'success');
  } catch (err) {
    errEl.textContent = err.message;
  }
}

async function doRegister(e) {
  e.preventDefault();
  const username = document.getElementById('regUsername').value;
  const email = document.getElementById('regEmail').value;
  const password = document.getElementById('regPassword').value;
  const errEl = document.getElementById('registerError');
  errEl.textContent = '';
  try {
    const data = await api('POST', '/api/register', { username, email, password });
    setAuth(data);
    closeModal('registerModal');
    showToast('Account created! Welcome, ' + data.username + '!', 'success');
  } catch (err) {
    errEl.textContent = err.message;
  }
}

function setAuth(data) {
  state.token = data.token;
  state.user = { id: data.id, username: data.username };
  localStorage.setItem('mcsl_token', data.token);
  localStorage.setItem('mcsl_user', JSON.stringify(state.user));
  updateNavAuth();
}

function logout() {
  state.token = null;
  state.user = null;
  localStorage.removeItem('mcsl_token');
  localStorage.removeItem('mcsl_user');
  updateNavAuth();
  navigate('home');
  showToast('Logged out', 'success');
}

function updateNavAuth() {
  const authEl = document.getElementById('navAuth');
  const userEl = document.getElementById('navUser');
  const addLink = document.getElementById('addServerLink');
  const myLink = document.getElementById('myServersLink');

  if (state.user) {
    authEl.style.display = 'none';
    userEl.style.display = 'flex';
    document.getElementById('userChipName').textContent = '⬛ ' + state.user.username;
    addLink.style.display = '';
    myLink.style.display = '';
  } else {
    authEl.style.display = 'flex';
    userEl.style.display = 'none';
    addLink.style.display = 'none';
    myLink.style.display = 'none';
  }
}

/* ─── Server List ────────────────────────────────────────────────────────── */
async function loadServers() {
  try {
    state.servers = await api('GET', '/api/servers');
    state.filteredServers = [...state.servers];
    renderServers();
    // Lazy-load statuses
    state.servers.forEach(s => fetchServerStatus(s));
  } catch (e) {
    document.getElementById('serverList').innerHTML =
      `<div class="empty-state"><div class="empty-state-icon">⚠</div><p>Failed to load servers</p></div>`;
  }
}

async function fetchServerStatus(server) {
  const key = `${server.host}:${server.port}`;
  if (state.statusCache[key]) {
    updateCardStatus(server.id, state.statusCache[key]);
    return;
  }
  try {
    const data = await api('GET', `/api/status/${server.host}/${server.port}`);
    state.statusCache[key] = data;
    updateCardStatus(server.id, data);
  } catch (e) {
    state.statusCache[key] = { online: false };
    updateCardStatus(server.id, { online: false });
  }
}

function updateCardStatus(serverId, status) {
  const dot = document.querySelector(`[data-card="${serverId}"] .status-dot`);
  const players = document.querySelector(`[data-card="${serverId}"] .player-count`);
  const motdEl = document.querySelector(`[data-card="${serverId}"] .server-motd`);
  const iconEl = document.querySelector(`[data-card="${serverId}"] .server-icon-placeholder`);

  if (dot) {
    dot.classList.toggle('online', status.online);
    dot.classList.toggle('offline', !status.online);
  }
  if (players) {
    players.textContent = status.online
      ? `${status.players?.online ?? 0} / ${status.players?.max ?? 0} players`
      : 'Offline';
  }
  if (motdEl && status.motd?.clean) {
    motdEl.innerHTML = parseMOTD(status.motd.html || status.motd.clean);
  }
  if (iconEl && status.icon) {
    const img = document.createElement('img');
    img.src = status.icon;
    img.className = 'server-icon';
    img.alt = 'Server icon';
    iconEl.replaceWith(img);
  }
}

function parseMOTD(motd) {
  if (!motd) return '';
  // Strip HTML tags from mc status API if any, handle color codes
  return motd
    .replace(/<span[^>]*>/g, '')
    .replace(/<\/span>/g, '')
    .replace(/§[0-9a-fklmnor]/gi, '')
    .trim();
}

function renderServers() {
  const list = document.getElementById('serverList');
  const countEl = document.getElementById('serverCountLabel');

  const search = (document.getElementById('searchInput')?.value || '').toLowerCase();
  const tagFilter = state.selectedTags;

  let filtered = state.servers.filter(s => {
    const matchesSearch = !search ||
      s.name.toLowerCase().includes(search) ||
      s.host.toLowerCase().includes(search) ||
      s.description.toLowerCase().includes(search);
    const matchesTag = !tagFilter || (s.tags && s.tags.includes(tagFilter));
    return matchesSearch && matchesTag;
  });

  countEl.textContent = `${filtered.length} servers`;

  if (filtered.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">🔍</div>
        <h3>No servers found</h3>
        <p>Try a different search or add your server!</p>
        <button class="btn btn-primary" onclick="navigate('add-server')">Add Your Server</button>
      </div>`;
    return;
  }

  list.innerHTML = filtered.map((server, i) => {
    const rank = i + 1;
    const rankClass = rank === 1 ? 'top1' : rank === 2 ? 'top2' : rank === 3 ? 'top3' : '';
    const rankLabel = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `#${rank}`;
    const tags = (server.tags || []).map(t => `<span class="tag-chip">${t}</span>`).join('');
    const hasVotifier = server.votifier?.enabled;

    return `
    <div class="server-card" data-card="${server.id}" onclick="openServerDetail('${server.id}')">
      <div class="server-rank ${rankClass}">${rankLabel}</div>
      <div class="server-card-main">
        <div class="server-icon-placeholder">🌍</div>
        <div class="server-info">
          <div class="server-name">${escHtml(server.name)} ${hasVotifier ? '<span style="color:var(--gold2);font-size:12px">⚡</span>' : ''}</div>
          <div class="server-motd">${escHtml(server.description || server.host)}</div>
          <div class="server-tags">${tags}</div>
        </div>
      </div>
      <div class="server-meta" onclick="event.stopPropagation()">
        <div class="server-status">
          <span class="status-dot"></span>
          <span style="color:var(--text3);font-size:12px">Checking...</span>
        </div>
        <span class="player-count">—</span>
        <span class="vote-count">⚔ ${server.monthlyVotes} votes</span>
        ${hasVotifier ? `<button class="vote-btn" onclick="openVoteModal('${server.id}')">▲ Vote</button>` : ''}
      </div>
    </div>`;
  }).join('');

  // Trigger status fetches for visible cards
  filtered.forEach(s => fetchServerStatus(s));
}

function filterServers() {
  renderServers();
}

function setTagFilter(tag) {
  state.selectedTags = tag;
  document.querySelectorAll('.tag-btn').forEach(btn => {
    btn.classList.toggle('active', btn.textContent.toLowerCase() === tag || (tag === '' && btn.textContent === 'All'));
  });
  renderServers();
}

/* ─── Server Detail ──────────────────────────────────────────────────────── */
function openServerDetail(id) {
  location.hash = `server/${id}`;
}

async function loadServerDetail(id) {
  const el = document.getElementById('serverDetail');
  el.innerHTML = '<div style="text-align:center;padding:60px;color:var(--text3)">Loading...</div>';

  try {
    const server = await api('GET', `/api/servers/${id}`);
    const isOwner = state.user && state.user.id === server.ownerId;

    // Get status
    let statusHtml = '<span class="status-dot"></span> Checking...';
    let motdHtml = escHtml(server.description || '');
    let iconHtml = `<div class="detail-icon" style="display:flex;align-items:center;justify-content:center;font-size:48px">🌍</div>`;
    let playersHtml = '—';

    // Fetch status async
    const statusKey = `${server.host}:${server.port}`;
    if (state.statusCache[statusKey]) {
      const st = state.statusCache[statusKey];
      statusHtml = `<span class="status-dot ${st.online ? 'online' : 'offline'}"></span> ${st.online ? 'Online' : 'Offline'}`;
      if (st.online) {
        playersHtml = `${st.players?.online ?? 0} / ${st.players?.max ?? 0}`;
        if (st.motd?.clean) motdHtml = parseMOTD(st.motd.html || st.motd.clean);
        if (st.icon) iconHtml = `<img src="${st.icon}" class="detail-icon" alt="icon">`;
      }
    }

    const tags = (server.tags || []).map(t => `<span class="tag-chip">${t}</span>`).join(' ');
    const links = [
      server.website ? `<a href="${escHtml(server.website)}" target="_blank" class="detail-link-btn">🌐 Website</a>` : '',
      server.discord ? `<a href="${escHtml(server.discord)}" target="_blank" class="detail-link-btn">💬 Discord</a>` : ''
    ].filter(Boolean).join('');

    el.innerHTML = `
      <button class="back-btn" onclick="history.back()">← Back to list</button>
      <div class="detail-hero">
        ${iconHtml}
        <div>
          <div class="detail-name">${escHtml(server.name)}</div>
          <div class="detail-motd" id="det-motd">${motdHtml}</div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">
            <span class="detail-ip" onclick="copyToClipboard('${escHtml(server.host + (server.port !== 25565 ? ':' + server.port : ''))}')">
              📋 ${escHtml(server.host)}${server.port !== 25565 ? ':' + server.port : ''}
            </span>
            ${tags}
          </div>
          ${links ? `<div class="detail-links">${links}</div>` : ''}
        </div>
        <div class="detail-actions">
          <div class="server-status" id="det-status">${statusHtml}</div>
          ${server.votifier ? `<button class="btn btn-gold" onclick="openVoteModal('${server.id}')">⚡ Vote</button>` : ''}
          ${isOwner ? `<button class="btn btn-outline btn-sm" onclick="openEditModal('${server.id}')">✏ Edit</button>` : ''}
        </div>
      </div>

      <div class="detail-stats">
        <div class="stat-box">
          <div class="stat-value" id="det-players">${playersHtml}</div>
          <div class="stat-label">Players Online</div>
        </div>
        <div class="stat-box">
          <div class="stat-value">${server.monthlyVotes}</div>
          <div class="stat-label">Votes This Month</div>
        </div>
        <div class="stat-box">
          <div class="stat-value">${server.totalVotes}</div>
          <div class="stat-label">Total Votes</div>
        </div>
      </div>

      ${server.description ? `
      <div class="detail-desc">
        <strong style="color:var(--text2);font-size:11px;letter-spacing:1px;text-transform:uppercase">About</strong>
        <p style="margin-top:8px">${escHtml(server.description)}</p>
      </div>` : ''}

      ${isOwner ? renderVoteLinkBox(server) : ''}
    `;

    // Async status update
    try {
      const st = await api('GET', `/api/status/${server.host}/${server.port}`);
      state.statusCache[statusKey] = st;
      const statusEl = document.getElementById('det-status');
      const playersEl = document.getElementById('det-players');
      const motdEl = document.getElementById('det-motd');
      if (statusEl) statusEl.innerHTML = `<span class="status-dot ${st.online ? 'online' : 'offline'}"></span> ${st.online ? 'Online' : 'Offline'}`;
      if (playersEl && st.online) playersEl.textContent = `${st.players?.online ?? 0} / ${st.players?.max ?? 0}`;
      if (motdEl && st.motd?.clean) motdEl.innerHTML = parseMOTD(st.motd.html || st.motd.clean);
      if (st.icon) {
        const iconEl = el.querySelector('.detail-icon');
        if (iconEl) {
          const img = document.createElement('img');
          img.src = st.icon;
          img.className = 'detail-icon';
          iconEl.replaceWith(img);
        }
      }
    } catch {}

  } catch (e) {
    el.innerHTML = `<div class="empty-state"><div class="empty-state-icon">⚠</div><h3>Server not found</h3></div>`;
  }
}

function renderVoteLinkBox(server) {
  // FIX 3: Use window.location.origin so this works on any host (Render, Railway, localhost)
  const origin = window.location.origin;
  const link = `${origin}/vote/${server.id}?player={player}`;
  return `
    <div class="votelink-box">
      <h3>⚡ VOTE LINK FOR PLAYERS</h3>
      <p style="font-size:13px;color:var(--text2);margin-bottom:12px">
        Share this link in your server's MOTD or welcome message. Replace <code style="color:var(--green2);background:rgba(0,0,0,0.3);padding:1px 5px;border-radius:3px">{player}</code> with the player's username, or let players fill in their IGN on the vote page.
      </p>
      <div class="votelink-row">
        <span class="votelink-url">${link}</span>
        <button class="btn btn-sm btn-outline" onclick="copyToClipboard('${link}')">Copy</button>
      </div>
      <p style="font-size:12px;color:var(--text3);margin-top:10px">
        📋 Minecraft MOTD example: <code style="color:var(--gold2)">Vote at your-site.onrender.com/vote/${server.id}?player=%player%</code>
      </p>
    </div>`;
}

/* ─── Add Server Form ────────────────────────────────────────────────────── */
function resetAddServerForm() {
  state.selectedTags_form = [];
  document.getElementById('addServerForm').reset();
  document.querySelectorAll('.tag-pick').forEach(b => b.classList.remove('selected'));
  document.getElementById('votifierEnabled').checked = false;
  document.getElementById('votifierFields').style.display = 'none';
  document.getElementById('voteLinkPreview').textContent = 'http://localhost:3000/vote/[your-server-id]?player={player}';
}

function toggleTag(tag) {
  const btn = document.querySelector(`.tag-pick[data-tag="${tag}"]`);
  if (state.selectedTags_form.includes(tag)) {
    state.selectedTags_form = state.selectedTags_form.filter(t => t !== tag);
    btn.classList.remove('selected');
  } else {
    state.selectedTags_form.push(tag);
    btn.classList.add('selected');
  }
}

function toggleVotifierFields() {
  const enabled = document.getElementById('votifierEnabled').checked;
  document.getElementById('votifierFields').style.display = enabled ? 'block' : 'none';
}

function updateVotifierHelp() {
  const type = document.getElementById('f_vtype').value;
  const label = document.getElementById('vkeyLabel');
  const hint = document.getElementById('vkeyHint');
  const helpBox = document.getElementById('votifierHelp');
  const textarea = document.getElementById('f_vkey');

  if (type === 'nuvotifier') {
    label.textContent = 'NuVotifier Token';
    textarea.placeholder = 'Paste your NuVotifier token here (from plugins/Votifier/config.yml → token field)';
    hint.textContent = 'Find this in: plugins/Votifier/config.yml under the "token" field';
    helpBox.innerHTML = `<div class="help-box">
      <span class="help-icon">📋</span>
      <div>
        <strong>NuVotifier v2:</strong> Install <a href="https://www.spigotmc.org/resources/nuvotifier.13449/" target="_blank">NuVotifier</a>.
        Open <code>plugins/Votifier/config.yml</code>, copy the <code>token</code> value. Default port is 8192.
      </div>
    </div>`;
  } else {
    label.textContent = 'Public Key (RSA)';
    textarea.placeholder = 'Paste your Votifier public key here (from plugins/Votifier/rsa/public.key)';
    hint.textContent = 'Find this in: plugins/Votifier/rsa/public.key on your server';
    helpBox.innerHTML = `<div class="help-box">
      <span class="help-icon">📋</span>
      <div>
        <strong>Classic Votifier:</strong> Install the <a href="https://www.spigotmc.org/resources/votifier.302/" target="_blank">Votifier plugin</a>.
        Copy the public key from <code>plugins/Votifier/rsa/public.key</code>. Default port is 8192.
      </div>
    </div>`;
  }
}

async function submitAddServer(e) {
  e.preventDefault();
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true;
  btn.innerHTML = 'Adding...';

  const votifierEnabled = document.getElementById('votifierEnabled').checked;
  const vhost = document.getElementById('f_vhost').value;
  const host = document.getElementById('f_host').value;

  const payload = {
    name: document.getElementById('f_name').value,
    host: host,
    port: document.getElementById('f_port').value || 25565,
    description: document.getElementById('f_desc').value,
    website: document.getElementById('f_website').value,
    discord: document.getElementById('f_discord').value,
    tags: state.selectedTags_form,
    votifier: votifierEnabled ? {
      type: document.getElementById('f_vtype').value,
      host: vhost || host,
      port: document.getElementById('f_vport').value || 8192,
      publicKey: document.getElementById('f_vkey').value
    } : null
  };

  try {
    const server = await api('POST', '/api/servers', payload);
    showToast('Server added successfully!', 'success');
    await loadServers();
    navigate('home');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<span>⊕ Add Server</span>';
  }
}

/* ─── My Servers ─────────────────────────────────────────────────────────── */
async function loadMyServers() {
  const el = document.getElementById('myServersList');
  el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--text3)">Loading...</div>';
  try {
    const servers = await api('GET', '/api/my-servers');
    if (servers.length === 0) {
      el.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">🗺</div>
          <h3>No servers yet</h3>
          <p>Add your first Minecraft server to the list!</p>
          <button class="btn btn-primary" onclick="navigate('add-server')">Add Server</button>
        </div>`;
      return;
    }
    el.innerHTML = servers.map(s => `
      <div class="my-server-card">
        <div style="font-size:36px">🌍</div>
        <div class="my-server-info">
          <div class="my-server-name">${escHtml(s.name)}</div>
          <div class="my-server-ip">${escHtml(s.host)}:${s.port}</div>
          <div style="margin-top:4px;font-size:13px;color:var(--text3)">
            ⚔ ${s.totalVotes} total votes
            ${s.votifier ? ' · <span style="color:var(--gold2)">⚡ Votifier enabled</span>' : ''}
          </div>
        </div>
        <div class="my-server-actions">
          <button class="btn btn-sm btn-outline" onclick="openServerDetail('${s.id}')">View</button>
          <button class="btn btn-sm btn-outline" onclick="openEditModal('${s.id}')">Edit</button>
          <button class="btn btn-sm btn-danger" onclick="deleteServer('${s.id}', '${escHtml(s.name)}')">Delete</button>
        </div>
      </div>
    `).join('');
  } catch (e) {
    el.innerHTML = `<div class="empty-state"><p>Failed to load servers</p></div>`;
  }
}

async function deleteServer(id, name) {
  if (!confirm(`Delete "${name}"? This cannot be undone.`)) return;
  try {
    await api('DELETE', `/api/servers/${id}`);
    showToast('Server deleted', 'success');
    loadMyServers();
    loadServers();
  } catch (e) {
    showToast(e.message, 'error');
  }
}

/* ─── Edit Server Modal ──────────────────────────────────────────────────── */
async function openEditModal(id) {
  openModal('editServerModal');
  const el = document.getElementById('editServerContent');
  el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--text3)">Loading...</div>';

  let server;
  try {
    // Get full server data from my-servers
    const servers = await api('GET', '/api/my-servers');
    server = servers.find(s => s.id === id);
    if (!server) throw new Error('Not found');
  } catch {
    el.innerHTML = '<p style="color:var(--red)">Failed to load server data</p>';
    return;
  }

  state.editingServerId = id;

  el.innerHTML = `
    <form onsubmit="submitEditServer(event)">
      <div class="form-row">
        <div class="form-group">
          <label>Server Name</label>
          <input type="text" id="e_name" value="${escHtml(server.name)}" required />
        </div>
        <div class="form-group">
          <label>Host</label>
          <input type="text" id="e_host" value="${escHtml(server.host)}" required />
        </div>
        <div class="form-group form-group-xs">
          <label>Port</label>
          <input type="number" id="e_port" value="${server.port}" />
        </div>
      </div>
      <div class="form-group">
        <label>Description</label>
        <textarea id="e_desc" rows="3">${escHtml(server.description || '')}</textarea>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label>Website</label>
          <input type="url" id="e_website" value="${escHtml(server.website || '')}" />
        </div>
        <div class="form-group">
          <label>Discord</label>
          <input type="url" id="e_discord" value="${escHtml(server.discord || '')}" />
        </div>
      </div>

      <div style="border-top:1px solid var(--border);margin:16px 0 20px;"></div>
      <h3 style="font-family:var(--font-px);font-size:9px;color:var(--text);margin-bottom:16px">⚡ Votifier</h3>

      <div class="votifier-toggle">
        <label class="toggle-switch">
          <input type="checkbox" id="e_vEnabled" onchange="toggleEditVotifier()" ${server.votifier ? 'checked' : ''} />
          <span class="toggle-slider"></span>
          <span>Enable Votifier</span>
        </label>
      </div>

      <div id="e_vFields" style="display:${server.votifier ? 'block' : 'none'}">
        <div class="form-row">
          <div class="form-group">
            <label>Type</label>
            <select id="e_vtype">
              <option value="classic" ${(!server.votifier || server.votifier.type === 'classic') ? 'selected' : ''}>Classic Votifier</option>
              <option value="nuvotifier" ${server.votifier?.type === 'nuvotifier' ? 'selected' : ''}>NuVotifier v2</option>
            </select>
          </div>
          <div class="form-group">
            <label>Votifier Host</label>
            <input type="text" id="e_vhost" value="${escHtml(server.votifier?.host || '')}" />
          </div>
          <div class="form-group form-group-xs">
            <label>Port</label>
            <input type="number" id="e_vport" value="${server.votifier?.port || 8192}" />
          </div>
        </div>
        <div class="form-group">
          <label id="e_vkeyLabel">${server.votifier?.type === 'nuvotifier' ? 'Token' : 'Public Key'}</label>
          <textarea id="e_vkey" rows="3" placeholder="Public key or token">${escHtml(server.votifier?.publicKey || '')}</textarea>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:8px">
          <button type="button" class="btn btn-sm btn-outline" onclick="testVotifier('${id}')">🧪 Test Votifier</button>
        </div>
        <div id="e_vtestResult"></div>
      </div>

      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:20px">
        <button type="button" class="btn btn-ghost" onclick="closeModal('editServerModal')">Cancel</button>
        <button type="submit" class="btn btn-primary">Save Changes</button>
      </div>
    </form>
  `;
}

function toggleEditVotifier() {
  const enabled = document.getElementById('e_vEnabled').checked;
  document.getElementById('e_vFields').style.display = enabled ? 'block' : 'none';
}

async function submitEditServer(e) {
  e.preventDefault();
  const id = state.editingServerId;
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true;

  const votifierEnabled = document.getElementById('e_vEnabled').checked;

  try {
    await api('PUT', `/api/servers/${id}`, {
      name: document.getElementById('e_name').value,
      host: document.getElementById('e_host').value,
      port: document.getElementById('e_port').value,
      description: document.getElementById('e_desc').value,
      website: document.getElementById('e_website').value,
      discord: document.getElementById('e_discord').value,
      votifier: votifierEnabled ? {
        type: document.getElementById('e_vtype').value,
        host: document.getElementById('e_vhost').value,
        port: document.getElementById('e_vport').value,
        publicKey: document.getElementById('e_vkey').value
      } : null
    });
    closeModal('editServerModal');
    showToast('Server updated!', 'success');
    loadMyServers();
    loadServers();
    // If on detail page, reload it
    if (location.hash.includes('server/')) loadServerDetail(id);
  } catch (e) {
    showToast(e.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function testVotifier(serverId) {
  const resultEl = document.getElementById('e_vtestResult');
  resultEl.innerHTML = '<span style="color:var(--text2);font-size:13px">Sending test vote...</span>';
  try {
    const data = await api('POST', `/api/test-votifier/${serverId}`);
    resultEl.innerHTML = `<div class="vote-result ${data.success ? 'success' : 'error'}">${data.message}</div>`;
  } catch (e) {
    resultEl.innerHTML = `<div class="vote-result error">${e.message}</div>`;
  }
}

/* ─── Vote Modal ─────────────────────────────────────────────────────────── */
async function openVoteModal(serverId, prefillPlayer) {
  if (!state.user) {
    openModal('loginModal');
    return;
  }

  openModal('voteModal');
  const content = document.getElementById('voteModalContent');
  content.innerHTML = '<div style="text-align:center;padding:30px;color:var(--text3)">Loading...</div>';

  try {
    const server = await api('GET', `/api/servers/${serverId}`);
    document.getElementById('voteModalTitle').textContent = `Vote: ${server.name}`;

    // Check if user can vote
    const voteStatus = await api('GET', `/api/vote-status/${serverId}`);

    const iconSrc = state.statusCache[`${server.host}:${server.port}`]?.icon || '';
    const iconEl = iconSrc
      ? `<img src="${iconSrc}" class="vote-server-icon" alt="icon">`
      : '<div class="vote-server-icon" style="display:flex;align-items:center;justify-content:center;font-size:24px;background:var(--bg3);border-radius:4px;">🌍</div>';

    if (!voteStatus.canVote) {
      content.innerHTML = `
        <div class="vote-server-info">
          ${iconEl}
          <div>
            <div class="vote-server-name">${escHtml(server.name)}</div>
            <div class="vote-server-ip">${escHtml(server.host)}</div>
          </div>
        </div>
        <div class="vote-result error">
          ⏳ You already voted for this server.<br/>
          Come back in <strong>${voteStatus.hoursLeft}h ${voteStatus.minutesLeft}m</strong>
        </div>
        <button class="btn btn-ghost btn-full" onclick="closeModal('voteModal')">Close</button>
      `;
      return;
    }

    const hasVotifier = server.votifier?.enabled;

    content.innerHTML = `
      <div class="vote-server-info">
        ${iconEl}
        <div>
          <div class="vote-server-name">${escHtml(server.name)}</div>
          <div class="vote-server-ip">${escHtml(server.host + (server.port !== 25565 ? ':' + server.port : ''))}</div>
        </div>
      </div>
      <div class="vote-body">
        ${hasVotifier
          ? '⚡ This server has <strong style="color:var(--gold2)">Votifier</strong> enabled — your vote will be sent directly to the server and you\'ll receive in-game rewards!'
          : '📊 Voting supports this server and helps it rank higher in the list.'}
        <br/><br/>
        Voting as: <strong style="color:var(--green)">${state.user.username}</strong>
      </div>
      <div id="voteResultEl"></div>
      <button class="btn btn-gold btn-full" id="voteSubmitBtn" onclick="submitVote('${serverId}')">
        ⚔ Cast My Vote
      </button>
    `;
  } catch (e) {
    content.innerHTML = `<div style="color:var(--red);padding:20px">${e.message}</div>`;
  }
}

async function submitVote(serverId) {
  const btn = document.getElementById('voteSubmitBtn');
  const resultEl = document.getElementById('voteResultEl');
  btn.disabled = true;
  btn.textContent = 'Voting...';

  try {
    const data = await api('POST', `/api/vote/${serverId}`);
    btn.style.display = 'none';

    let msg = '✅ Vote recorded! Thanks for supporting this server.';
    if (data.votifier) {
      msg += data.votifier.sent
        ? '<br/>⚡ Your vote was sent to the server — check in-game for rewards!'
        : `<br/>⚠ Votifier: ${data.votifier.message}`;
    }
    resultEl.innerHTML = `<div class="vote-result success">${msg}</div>`;
    resultEl.innerHTML += `<button class="btn btn-ghost btn-full" onclick="closeModal('voteModal')">Close</button>`;

    // Update vote counts in list
    loadServers();
    showToast('Vote submitted!', 'success');
  } catch (e) {
    btn.disabled = false;
    btn.textContent = '⚔ Cast My Vote';
    resultEl.innerHTML = `<div class="vote-result error">${e.message}</div>`;
  }
}

/* ─── Modals ─────────────────────────────────────────────────────────────── */
function openModal(id) {
  document.getElementById(id).classList.add('open');
}

function closeModal(id) {
  document.getElementById(id).classList.remove('open');
}

function closeModalOutside(e, id) {
  if (e.target === e.currentTarget) closeModal(id);
}

function switchModal(from, to) {
  closeModal(from);
  openModal(to);
}

/* ─── Toast ──────────────────────────────────────────────────────────────── */
let toastTimer;
function showToast(msg, type = '') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `toast ${type} show`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3000);
}

/* ─── Utilities ──────────────────────────────────────────────────────────── */
function escHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function copyToClipboard(text) {
  navigator.clipboard.writeText(text).then(() => showToast('Copied!', 'success'));
}

// Keyboard: ESC closes modals
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    document.querySelectorAll('.modal-overlay.open').forEach(m => m.classList.remove('open'));
  }
});
