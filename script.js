(() => {
  'use strict';

  const STORAGE_KEYS = {
    MESSAGES: 'gemini_nano_messages',
    SETTINGS: 'gemini_nano_settings',
    THEME: 'gemini_nano_theme',
  };

  const DEFAULT_SETTINGS = {
    lang: 'en',
    temperature: 1.0,
    topK: 3,
    systemPrompt: '',
  };

  const EMPTY_GREETINGS = [
    'What can I help with?',
    'How can I help today?',
    'What would you like to work on?',
    'Ask anything to get started.',
    'What is on your mind?',
  ];

  const MAX_ATTACHMENTS = 5;
  const MAX_FILE_BYTES = 10 * 1024 * 1024;
  const MAX_TEXT_CHARS = 32000;
  const MAX_PERSISTED_DATA_URL_LENGTH = 512 * 1024;

  const TEXT_EXTENSIONS = new Set([
    'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'xml', 'yaml', 'yml',
    'toml', 'ini', 'conf', 'cfg', 'log', 'sql', 'html', 'htm', 'css', 'scss',
    'less', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'java', 'c', 'cpp',
    'cc', 'h', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'swift', 'kt', 'sh',
    'bash', 'zsh', 'ps1', 'bat', 'env', 'gitignore', 'dockerfile', 'makefile',
    'svg', 'vue', 'svelte', 'astro', 'r', 'lua', 'pl', 'tex',
  ]);

  const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif']);
  const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'webm', 'm4a', 'aac', 'flac']);

  const els = {
    statusPill: document.getElementById('status-pill'),
    statusText: document.getElementById('status-text'),
    themeBtn: document.getElementById('theme-btn'),
    settingsBtn: document.getElementById('settings-btn'),
    exportChatBtn: document.getElementById('export-chat-btn'),
    newChatBtn: document.getElementById('new-chat-btn'),
    settingsPanel: document.getElementById('settings-panel'),
    closeSettingsBtn: document.getElementById('close-settings-btn'),
    settingLang: document.getElementById('setting-lang'),
    settingTemp: document.getElementById('setting-temp'),
    tempValue: document.getElementById('temp-value'),
    settingTopK: document.getElementById('setting-topk'),
    topkValue: document.getElementById('topk-value'),
    settingSystem: document.getElementById('setting-system'),
    resetSettingsBtn: document.getElementById('reset-settings-btn'),
    chatArea: document.getElementById('chat-area'),
    emptyState: document.getElementById('empty-state'),
    emptyGreeting: document.getElementById('empty-greeting'),
    messages: document.getElementById('messages'),
    composerWrap: document.getElementById('composer-wrap'),
    composerNotice: document.getElementById('composer-notice'),
    attachmentList: document.getElementById('attachment-list'),
    chatForm: document.getElementById('chat-form'),
    fileInput: document.getElementById('file-input'),
    attachBtn: document.getElementById('attach-btn'),
    promptInput: document.getElementById('prompt-input'),
    sendBtn: document.getElementById('send-btn'),
  };

  const state = {
    settings: { ...DEFAULT_SETTINGS },
    modelParams: {
      defaultTemperature: 1.0,
      maxTemperature: 2.0,
      defaultTopK: 3,
      maxTopK: 128,
    },
    messages: [],
    pendingAttachments: [],
    session: null,
    sessionConfigKey: null,
    availability: 'checking',
    isGenerating: false,
    abortController: null,
  };

  function getLanguageModelApi() {
    if ('LanguageModel' in self) return self.LanguageModel;
    if (self.ai && self.ai.languageModel) return self.ai.languageModel;
    return null;
  }

  function storageGet(keys) {
    return new Promise((resolve) => {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        chrome.storage.local.get(keys, resolve);
      } else {
        resolve({});
      }
    });
  }

  function storageSet(items) {
    return new Promise((resolve) => {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        chrome.storage.local.set(items, () => {
          resolve(!chrome.runtime?.lastError);
        });
      } else {
        resolve(true);
      }
    });
  }

  /* ---------------- Theme ---------------- */

  function applyTheme(theme) {
    if (theme === 'dark' || theme === 'light') {
      document.documentElement.setAttribute('data-theme', theme);
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  }

  async function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme');
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark = current ? current === 'dark' : prefersDark;
    const next = isDark ? 'light' : 'dark';
    applyTheme(next);
    await storageSet({ [STORAGE_KEYS.THEME]: next });
  }

  /* ---------------- Settings ---------------- */

  function syncSettingsUI() {
    els.settingLang.value = state.settings.lang;
    els.settingTemp.max = String(state.modelParams.maxTemperature);
    els.settingTemp.value = String(
      Math.min(state.settings.temperature, state.modelParams.maxTemperature)
    );
    els.tempValue.textContent = Number(els.settingTemp.value).toFixed(1);

    els.settingTopK.max = String(state.modelParams.maxTopK);
    els.settingTopK.value = String(
      Math.min(state.settings.topK, state.modelParams.maxTopK)
    );
    els.topkValue.textContent = els.settingTopK.value;

    els.settingSystem.value = state.settings.systemPrompt;
  }

  async function saveSettings() {
    await storageSet({ [STORAGE_KEYS.SETTINGS]: state.settings });
  }

  function getSessionConfigKey(modalities = { image: false, audio: false }) {
    return JSON.stringify({
      lang: state.settings.lang,
      temperature: state.settings.temperature,
      topK: state.settings.topK,
      systemPrompt: state.settings.systemPrompt,
      image: Boolean(modalities.image),
      audio: Boolean(modalities.audio),
    });
  }

  /* ---------------- Model Availability ---------------- */

  function normalizeAvailability(raw) {
    if (raw === 'available' || raw === 'readily') return 'available';
    if (raw === 'downloadable' || raw === 'after-download') return 'downloadable';
    if (raw === 'downloading') return 'downloading';
    return 'unavailable';
  }

  function buildLanguageOptions(modalities = { image: false, audio: false }) {
    const expectedInputs = [{ type: 'text', languages: [state.settings.lang] }];
    if (modalities.image) expectedInputs.push({ type: 'image' });
    if (modalities.audio) expectedInputs.push({ type: 'audio' });
    return {
      expectedInputs,
      expectedOutputs: [{ type: 'text', languages: [state.settings.lang] }],
    };
  }

  function setStatusUI(status, progressPct = null) {
    state.availability = status;
    els.statusPill.className = 'status-pill';

    if (status === 'available') {
      els.statusPill.classList.add('status-ready');
      els.statusText.textContent = 'Ready';
      els.statusPill.title = 'Gemini Nano is ready';
    } else if (status === 'downloadable') {
      els.statusPill.classList.add('status-download');
      els.statusText.textContent = 'Standby';
      els.statusPill.title = 'Model initializes on first message';
    } else if (status === 'downloading') {
      els.statusPill.classList.add('status-downloading');
      const pct = progressPct !== null ? Math.round(progressPct * 100) : null;
      els.statusText.textContent = pct !== null ? `Preparing ${pct}%` : 'Preparing';
      els.statusPill.title = 'Chrome is preparing Gemini Nano on-device';
    } else {
      els.statusPill.classList.add('status-unavailable');
      els.statusText.textContent = 'Unavailable';
      els.statusPill.title =
        'Requires Chrome 138+ with chrome://flags/#prompt-api-for-gemini-nano enabled';
    }

    updateComposerState();
  }

  async function checkAvailability() {
    const api = getLanguageModelApi();
    if (!api) {
      setStatusUI('unavailable');
      return;
    }

    try {
      if (typeof api.params === 'function') {
        const params = await api.params();
        if (params) {
          state.modelParams = {
            defaultTemperature: params.defaultTemperature ?? 1.0,
            maxTemperature: params.maxTemperature ?? 2.0,
            defaultTopK: params.defaultTopK ?? 3,
            maxTopK: params.maxTopK ?? 128,
          };
          syncSettingsUI();
        }
      }
    } catch {
      // params() may reject if model is not yet downloaded
    }

    let rawStatus = 'unavailable';
    try {
      rawStatus = await api.availability(buildLanguageOptions());
    } catch {
      try {
        rawStatus = await api.availability();
      } catch {
        rawStatus = 'unavailable';
      }
    }

    setStatusUI(normalizeAvailability(rawStatus));
  }

  /* ---------------- File Attachment Helpers ---------------- */

  function formatFileSize(bytes) {
    if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function getFileExtension(filename) {
    const base = (filename || '').split('/').pop().split('\\').pop();
    const dotIdx = base.lastIndexOf('.');
    if (dotIdx <= 0) return base.replace(/^\./, '').toLowerCase();
    return base.slice(dotIdx + 1).toLowerCase();
  }

  async function isLikelyTextFile(file) {
    if (file.size > 512 * 1024) return false;
    try {
      const sample = await file.slice(0, 4096).arrayBuffer();
      const bytes = new Uint8Array(sample);
      for (let i = 0; i < bytes.length; i += 1) {
        if (bytes[i] === 0) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  async function classifyFile(file) {
    const mime = (file.type || '').toLowerCase();
    const ext = getFileExtension(file.name);

    if (mime === 'image/svg+xml' || ext === 'svg') return 'text';
    if (mime.startsWith('image/') || IMAGE_EXTENSIONS.has(ext)) return 'image';
    if (mime.startsWith('audio/') || AUDIO_EXTENSIONS.has(ext)) return 'audio';
    if (
      mime.startsWith('text/') ||
      mime === 'application/json' ||
      mime === 'application/ld+json' ||
      mime === 'application/xml' ||
      mime === 'application/javascript' ||
      mime === 'application/typescript' ||
      mime === 'application/x-yaml' ||
      mime === 'application/yaml' ||
      mime === 'application/csv' ||
      TEXT_EXTENSIONS.has(ext)
    ) {
      return 'text';
    }
    if (!mime && (await isLikelyTextFile(file))) {
      return 'text';
    }
    return null;
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(reader.error || new Error('Failed to read file.'));
      reader.readAsDataURL(file);
    });
  }

  function dataUrlToBlob(dataUrl) {
    try {
      const [header, base64] = dataUrl.split(',');
      if (!header || !base64) return null;
      const mimeMatch = header.match(/data:([^;]+)/);
      const mimeType = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
      const binary = atob(base64);
      const len = binary.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Blob([bytes], { type: mimeType });
    } catch {
      return null;
    }
  }

  function showComposerNotice(message, variant = 'error') {
    els.composerNotice.innerHTML = '';
    els.composerNotice.className = 'composer-notice';
    if (variant === 'info') {
      els.composerNotice.classList.add('is-info');
    }

    const textEl = document.createElement('span');
    textEl.textContent = message;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'composer-notice-close';
    closeBtn.title = 'Dismiss';
    closeBtn.setAttribute('aria-label', 'Dismiss notice');
    closeBtn.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
    closeBtn.addEventListener('click', clearComposerNotice);

    els.composerNotice.appendChild(textEl);
    els.composerNotice.appendChild(closeBtn);
    els.composerNotice.hidden = false;
  }

  function clearComposerNotice() {
    els.composerNotice.hidden = true;
    els.composerNotice.innerHTML = '';
  }

  function revokeAttachmentUrls(attachments) {
    if (!Array.isArray(attachments)) return;
    for (const att of attachments) {
      if (att.previewUrl && att.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(att.previewUrl);
      }
    }
  }

  function renderPendingAttachments() {
    els.attachmentList.innerHTML = '';
    if (state.pendingAttachments.length === 0) {
      els.attachmentList.hidden = true;
      return;
    }

    els.attachmentList.hidden = false;
    state.pendingAttachments.forEach((att) => {
      const chip = document.createElement('div');
      chip.className = 'attachment-chip';
      chip.title = `${att.name} (${formatFileSize(att.size)})`;

      if (att.kind === 'image' && (att.previewUrl || att.dataUrl)) {
        const thumb = document.createElement('img');
        thumb.className = 'attachment-chip-thumb';
        thumb.src = att.previewUrl || att.dataUrl;
        thumb.alt = att.name;
        chip.appendChild(thumb);
      } else {
        const icon = document.createElement('span');
        icon.className = 'attachment-chip-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML =
          att.kind === 'audio'
            ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>'
            : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
        chip.appendChild(icon);
      }

      const name = document.createElement('span');
      name.className = 'attachment-chip-name';
      name.textContent = att.name;
      chip.appendChild(name);

      const size = document.createElement('span');
      size.className = 'attachment-chip-size';
      size.textContent = formatFileSize(att.size);
      chip.appendChild(size);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'attachment-remove-btn';
      removeBtn.title = `Remove ${att.name}`;
      removeBtn.setAttribute('aria-label', `Remove ${att.name}`);
      removeBtn.innerHTML =
        '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
      removeBtn.addEventListener('click', () => removePendingAttachment(att.id));
      chip.appendChild(removeBtn);

      els.attachmentList.appendChild(chip);
    });
  }

  function removePendingAttachment(id) {
    const idx = state.pendingAttachments.findIndex((a) => a.id === id);
    if (idx === -1) return;
    const [removed] = state.pendingAttachments.splice(idx, 1);
    revokeAttachmentUrls([removed]);
    renderPendingAttachments();
    updateComposerState();
  }

  function clearPendingAttachments() {
    revokeAttachmentUrls(state.pendingAttachments);
    state.pendingAttachments = [];
    if (els.fileInput) els.fileInput.value = '';
    renderPendingAttachments();
  }

  async function addFilesToPending(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    clearComposerNotice();
    const notices = [];
    let truncatedAny = false;

    for (const file of files) {
      if (state.pendingAttachments.length >= MAX_ATTACHMENTS) {
        notices.push(`Maximum ${MAX_ATTACHMENTS} files per message.`);
        break;
      }

      if (file.size > MAX_FILE_BYTES) {
        notices.push(`"${file.name}" exceeds the ${formatFileSize(MAX_FILE_BYTES)} limit.`);
        continue;
      }

      const kind = await classifyFile(file);
      if (!kind) {
        notices.push(`"${file.name}" is not a supported file type (text, code, image, or audio).`);
        continue;
      }

      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      if (kind === 'text') {
        let textContent = await file.text();
        let truncated = false;
        if (textContent.length > MAX_TEXT_CHARS) {
          textContent = `${textContent.slice(0, MAX_TEXT_CHARS)}\n\n[... truncated to ${MAX_TEXT_CHARS.toLocaleString()} characters ...]`;
          truncated = true;
          truncatedAny = true;
        }
        state.pendingAttachments.push({
          id,
          name: file.name,
          mimeType: file.type || 'text/plain',
          size: file.size,
          kind: 'text',
          textContent,
          truncated,
        });
      } else {
        const previewUrl = kind === 'image' ? URL.createObjectURL(file) : null;
        let dataUrl = null;
        try {
          const readUrl = await readFileAsDataUrl(file);
          if (readUrl && readUrl.length <= MAX_PERSISTED_DATA_URL_LENGTH) {
            dataUrl = readUrl;
          }
        } catch {
          // Preview URL and in-memory Blob remain available for this session
        }

        state.pendingAttachments.push({
          id,
          name: file.name,
          mimeType: file.type || (kind === 'image' ? 'image/png' : 'audio/mpeg'),
          size: file.size,
          kind,
          blob: file,
          previewUrl,
          dataUrl,
        });
      }
    }

    renderPendingAttachments();
    updateComposerState();

    if (notices.length > 0) {
      showComposerNotice(notices[0], 'error');
    } else if (truncatedAny) {
      showComposerNotice(
        `Large text file(s) were truncated to ${MAX_TEXT_CHARS.toLocaleString()} characters to fit model context.`,
        'info'
      );
    }
  }

  function getAttachmentBlob(att) {
    if (att.blob instanceof Blob) return att.blob;
    if (typeof att.dataUrl === 'string' && att.dataUrl) {
      return dataUrlToBlob(att.dataUrl);
    }
    return null;
  }

  function collectRequiredModalities(messages) {
    let image = false;
    let audio = false;
    for (const msg of messages) {
      if (!Array.isArray(msg?.attachments)) continue;
      for (const att of msg.attachments) {
        if (att.kind === 'image' && getAttachmentBlob(att)) image = true;
        if (att.kind === 'audio' && getAttachmentBlob(att)) audio = true;
      }
    }
    return { image, audio };
  }

  function buildUserPromptPayload(msg, modalities) {
    const attachments = Array.isArray(msg.attachments) ? msg.attachments : [];
    const textBlocks = [];
    const mediaParts = [];

    for (const att of attachments) {
      if (att.kind === 'text' && typeof att.textContent === 'string') {
        textBlocks.push(`[Attached file: ${att.name}]\n\`\`\`\n${att.textContent}\n\`\`\``);
      } else if (att.kind === 'image' || att.kind === 'audio') {
        const blob = getAttachmentBlob(att);
        if (blob && modalities[att.kind]) {
          mediaParts.push({ type: att.kind, value: blob });
        } else {
          textBlocks.push(`[Attached ${att.kind}: ${att.name}]`);
        }
      }
    }

    const userText = (msg.content || '').trim();
    const parts = [];
    if (textBlocks.length > 0) parts.push(textBlocks.join('\n\n'));
    if (userText) {
      parts.push(userText);
    } else if (attachments.length > 0) {
      parts.push('Please analyze the attached file(s).');
    }

    const combinedText = parts.join('\n\n');

    if (mediaParts.length === 0) {
      return combinedText;
    }

    return [
      { type: 'text', value: combinedText },
      ...mediaParts,
    ];
  }

  /* ---------------- Session Management ---------------- */

  function destroySession() {
    if (state.session) {
      try {
        state.session.destroy();
      } catch {
        // Ignore destroy errors
      }
      state.session = null;
      state.sessionConfigKey = null;
    }
  }

  async function ensureSession(historyToReplay = state.messages, requiredModalities = null) {
    const api = getLanguageModelApi();
    if (!api) {
      throw new Error('Chrome Prompt API (LanguageModel) is not available.');
    }

    const modalities = requiredModalities || collectRequiredModalities(historyToReplay);
    const configKey = getSessionConfigKey(modalities);
    if (state.session && state.sessionConfigKey === configKey) {
      return state.session;
    }

    destroySession();

    const initialPrompts = [];
    if (state.settings.systemPrompt.trim()) {
      initialPrompts.push({
        role: 'system',
        content: state.settings.systemPrompt.trim(),
      });
    }

    for (const msg of historyToReplay) {
      if (msg.role === 'user') {
        const hasAttachments = Array.isArray(msg.attachments) && msg.attachments.length > 0;
        if (msg.content || hasAttachments) {
          initialPrompts.push({
            role: 'user',
            content: buildUserPromptPayload(msg, modalities),
          });
        }
      } else if (msg.role === 'assistant' && msg.content) {
        initialPrompts.push({ role: 'assistant', content: msg.content });
      }
    }

    const createOptions = {
      temperature: Number(state.settings.temperature),
      topK: Number(state.settings.topK),
      ...buildLanguageOptions(modalities),
      monitor(m) {
        m.addEventListener('downloadprogress', (e) => {
          const loaded = typeof e.loaded === 'number' ? e.loaded : 0;
          setStatusUI('downloading', loaded);
        });
      },
    };

    if (initialPrompts.length > 0) {
      createOptions.initialPrompts = initialPrompts;
    }

    let session;
    try {
      session = await api.create(createOptions);
    } catch (err) {
      if (modalities.image || modalities.audio) {
        const kindList = [modalities.image && 'image', modalities.audio && 'audio']
          .filter(Boolean)
          .join('/');
        throw new Error(
          `This Chrome / Gemini Nano build does not support ${kindList} input (${err?.message || 'NotSupportedError'}). Try a text/code file or enable chrome://flags/#prompt-api-for-gemini-nano-multimodal-input.`
        );
      }
      // Fallback if expectedInputs/expectedOutputs is not supported by this Chrome build
      delete createOptions.expectedInputs;
      delete createOptions.expectedOutputs;
      session = await api.create(createOptions);
    }

    state.session = session;
    state.sessionConfigKey = configKey;
    setStatusUI('available');
    return session;
  }

  /* ---------------- Markdown Rendering ---------------- */

  function escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatInline(escaped) {
    return escaped
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  }

  function renderTextSegment(text) {
    const lines = text.split('\n');
    let html = '';
    let inUl = false;
    let inOl = false;

    const closeLists = () => {
      if (inUl) {
        html += '</ul>';
        inUl = false;
      }
      if (inOl) {
        html += '</ol>';
        inOl = false;
      }
    };

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      const escaped = escapeHtml(line);

      if (!line.trim()) {
        closeLists();
        continue;
      }

      const h3 = escaped.match(/^###\s+(.+)$/);
      const h2 = escaped.match(/^##\s+(.+)$/);
      const h1 = escaped.match(/^#\s+(.+)$/);
      const ul = escaped.match(/^[-*]\s+(.+)$/);
      const ol = escaped.match(/^\d+\.\s+(.+)$/);

      if (h3) {
        closeLists();
        html += `<h3>${formatInline(h3[1])}</h3>`;
      } else if (h2) {
        closeLists();
        html += `<h2>${formatInline(h2[1])}</h2>`;
      } else if (h1) {
        closeLists();
        html += `<h1>${formatInline(h1[1])}</h1>`;
      } else if (ul) {
        if (inOl) {
          html += '</ol>';
          inOl = false;
        }
        if (!inUl) {
          html += '<ul>';
          inUl = true;
        }
        html += `<li>${formatInline(ul[1])}</li>`;
      } else if (ol) {
        if (inUl) {
          html += '</ul>';
          inUl = false;
        }
        if (!inOl) {
          html += '<ol>';
          inOl = true;
        }
        html += `<li>${formatInline(ol[1])}</li>`;
      } else {
        closeLists();
        html += `<p>${formatInline(escaped)}</p>`;
      }
    }

    closeLists();
    return html || '<p></p>';
  }

  function renderMarkdown(markdown) {
    const codeFenceRe = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
    let result = '';
    let lastIndex = 0;
    let match;

    while ((match = codeFenceRe.exec(markdown)) !== null) {
      if (match.index > lastIndex) {
        result += renderTextSegment(markdown.slice(lastIndex, match.index));
      }

      const lang = escapeHtml(match[1] || 'text');
      const code = escapeHtml(match[2].replace(/\n$/, ''));
      result += `
        <div class="code-block">
          <div class="code-header">
            <span>${lang}</span>
            <button type="button" class="code-copy-btn">Copy</button>
          </div>
          <pre><code>${code}</code></pre>
        </div>
      `;
      lastIndex = codeFenceRe.lastIndex;
    }

    if (lastIndex < markdown.length) {
      result += renderTextSegment(markdown.slice(lastIndex));
    }

    return result;
  }

  /* ---------------- Chat UI ---------------- */

  function isNearBottom() {
    const { scrollTop, scrollHeight, clientHeight } = els.chatArea;
    return scrollHeight - scrollTop - clientHeight < 80;
  }

  function scrollToBottom(force = false) {
    if (force || isNearBottom()) {
      els.chatArea.scrollTop = els.chatArea.scrollHeight;
    }
  }

  function createActionBtn(label, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'msg-action-btn';
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function renderMessageElement(msg, index) {
    const wrapper = document.createElement('div');
    wrapper.className = `msg msg-${msg.role}`;
    if (msg.isError) wrapper.classList.add('is-error');

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';

    if (msg.role === 'user') {
      if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
        const attachmentsEl = document.createElement('div');
        attachmentsEl.className = 'msg-attachments';

        for (const att of msg.attachments) {
          const imgSrc = att.kind === 'image' ? (att.previewUrl || att.dataUrl) : null;
          if (imgSrc) {
            const img = document.createElement('img');
            img.className = 'msg-attachment-thumb';
            img.src = imgSrc;
            img.alt = att.name;
            img.title = `${att.name} (${formatFileSize(att.size)})`;
            attachmentsEl.appendChild(img);
          } else {
            const chip = document.createElement('span');
            chip.className = 'msg-attachment-chip';
            chip.title = `${att.name} (${formatFileSize(att.size)})`;

            const nameEl = document.createElement('span');
            nameEl.className = 'msg-attachment-name';
            nameEl.textContent = att.name;

            const metaEl = document.createElement('span');
            metaEl.className = 'msg-attachment-meta';
            metaEl.textContent = formatFileSize(att.size);

            chip.appendChild(nameEl);
            chip.appendChild(metaEl);
            attachmentsEl.appendChild(chip);
          }
        }

        bubble.appendChild(attachmentsEl);
      }

      if (msg.content) {
        const textEl = document.createElement('div');
        textEl.className = 'msg-text';
        textEl.textContent = msg.content;
        bubble.appendChild(textEl);
      }
    } else if (msg.isStreaming && !msg.content) {
      bubble.innerHTML = '<div class="typing-dots"><span></span><span></span><span></span></div>';
    } else if (msg.isError) {
      bubble.textContent = msg.content;
    } else {
      bubble.innerHTML = renderMarkdown(msg.content);
    }

    wrapper.appendChild(bubble);

    if (msg.role === 'assistant' && !msg.isStreaming && msg.content) {
      const actions = document.createElement('div');
      actions.className = 'msg-actions';

      const copyBtn = createActionBtn('Copy', async () => {
        await navigator.clipboard.writeText(msg.content);
        copyBtn.textContent = 'Copied';
        setTimeout(() => {
          copyBtn.textContent = 'Copy';
        }, 1400);
      });
      actions.appendChild(copyBtn);

      if (index === state.messages.length - 1 && !state.isGenerating) {
        const regenBtn = createActionBtn('Regenerate', () => regenerateLast());
        actions.appendChild(regenBtn);
      }

      wrapper.appendChild(actions);
    }

    return wrapper;
  }

  function renderAllMessages() {
    els.messages.innerHTML = '';
    const hasMessages = state.messages.length > 0;
    els.emptyState.hidden = hasMessages;

    state.messages.forEach((msg, index) => {
      els.messages.appendChild(renderMessageElement(msg, index));
    });

    updateExportButtonState();
  }

  function updateComposerState() {
    if (els.attachBtn) {
      els.attachBtn.disabled = state.isGenerating || state.availability === 'unavailable';
    }

    if (state.isGenerating) {
      els.sendBtn.disabled = false;
      els.sendBtn.type = 'button';
      els.sendBtn.classList.add('is-stop');
      els.sendBtn.title = 'Stop generating';
      els.sendBtn.setAttribute('aria-label', 'Stop generating');
      return;
    }

    const hasInput =
      els.promptInput.value.trim().length > 0 || state.pendingAttachments.length > 0;
    const canSend = state.availability !== 'unavailable' && hasInput;

    els.sendBtn.type = 'submit';
    els.sendBtn.classList.remove('is-stop');
    els.sendBtn.title = 'Send message';
    els.sendBtn.setAttribute('aria-label', 'Send message');
    els.sendBtn.disabled = !canSend;
  }

  function autoResizeTextarea() {
    els.promptInput.style.height = 'auto';
    els.promptInput.style.height = `${Math.min(els.promptInput.scrollHeight, 140)}px`;
  }

  function serializeAttachmentForStorage(att, includeContent = true) {
    const out = {
      name: att.name,
      mimeType: att.mimeType,
      size: att.size,
      kind: att.kind,
    };
    if (includeContent && att.kind === 'text' && typeof att.textContent === 'string') {
      out.textContent = att.textContent;
      if (att.truncated) out.truncated = true;
    }
    if (includeContent && typeof att.dataUrl === 'string' && att.dataUrl.length <= MAX_PERSISTED_DATA_URL_LENGTH) {
      out.dataUrl = att.dataUrl;
    }
    return out;
  }

  function getExportableMessages() {
    return state.messages.filter(
      (m) =>
        !m.isError &&
        !m.isStreaming &&
        (Boolean(m.content) || (Array.isArray(m.attachments) && m.attachments.length > 0))
    );
  }

  function updateExportButtonState() {
    if (!els.exportChatBtn) return;
    els.exportChatBtn.disabled = state.isGenerating || getExportableMessages().length === 0;
  }

  function formatExportTimestamp(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  }

  function exportChatAsJson() {
    const exportable = getExportableMessages();
    if (exportable.length === 0) return;

    const now = new Date();
    const payload = {
      app: 'Gemini Nano',
      version: 1,
      exportedAt: now.toISOString(),
      settings: {
        lang: state.settings.lang,
        temperature: state.settings.temperature,
        topK: state.settings.topK,
        systemPrompt: state.settings.systemPrompt,
      },
      messages: exportable.map((msg) => {
        const entry = {
          role: msg.role,
          content: msg.content || '',
        };
        if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
          entry.attachments = msg.attachments.map((att) => {
            const out = {
              name: att.name,
              mimeType: att.mimeType,
              size: att.size,
              kind: att.kind,
            };
            if (att.kind === 'text' && typeof att.textContent === 'string') {
              out.content = att.textContent;
            }
            if (att.truncated) {
              out.truncated = true;
            }
            return out;
          });
        }
        return entry;
      }),
    };

    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `gemini-nano-chat-${formatExportTimestamp(now)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function saveMessages() {
    const serialize = (includeContent) =>
      getExportableMessages().map((m) => {
        const clean = { role: m.role, content: m.content || '' };
        if (Array.isArray(m.attachments) && m.attachments.length > 0) {
          clean.attachments = m.attachments.map((att) =>
            serializeAttachmentForStorage(att, includeContent)
          );
        }
        return clean;
      });

    const ok = await storageSet({ [STORAGE_KEYS.MESSAGES]: serialize(true) });
    if (!ok) {
      // Retry without embedded attachment payloads if storage quota is tight
      await storageSet({ [STORAGE_KEYS.MESSAGES]: serialize(false) });
    }
  }

  /* ---------------- Prompt Execution ---------------- */

  async function runAssistantTurn(userMsg, historyBeforePrompt) {
    state.isGenerating = true;
    state.abortController = new AbortController();
    updateComposerState();
    updateExportButtonState();

    const assistantMsg = {
      role: 'assistant',
      content: '',
      isStreaming: true,
      isError: false,
    };
    state.messages.push(assistantMsg);
    renderAllMessages();
    scrollToBottom(true);

    try {
      const requiredModalities = collectRequiredModalities([...historyBeforePrompt, userMsg]);
      const session = await ensureSession(historyBeforePrompt, requiredModalities);
      const payload = buildUserPromptPayload(userMsg, requiredModalities);
      const promptArg = Array.isArray(payload) ? [{ role: 'user', content: payload }] : payload;
      const stream = session.promptStreaming(promptArg, {
        signal: state.abortController.signal,
      });

      for await (const chunk of stream) {
        assistantMsg.content += chunk;
        const lastEl = els.messages.lastElementChild;
        if (lastEl) {
          const bubble = lastEl.querySelector('.msg-bubble');
          if (bubble) {
            bubble.innerHTML = renderMarkdown(assistantMsg.content);
          }
        }
        scrollToBottom(false);
      }

      assistantMsg.isStreaming = false;
      if (!assistantMsg.content.trim()) {
        assistantMsg.content = '(Empty response)';
      }
    } catch (err) {
      assistantMsg.isStreaming = false;
      if (err && err.name === 'AbortError') {
        if (!assistantMsg.content.trim()) {
          state.messages.pop();
        }
      } else {
        assistantMsg.isError = true;
        assistantMsg.content = err?.message || 'Failed to generate a response.';
      }
    } finally {
      state.isGenerating = false;
      state.abortController = null;
      renderAllMessages();
      updateComposerState();
      scrollToBottom(false);
      await saveMessages();
    }
  }

  async function sendPrompt(rawText) {
    const text = rawText.trim();
    const attachments = state.pendingAttachments.slice();
    if ((!text && attachments.length === 0) || state.isGenerating || state.availability === 'unavailable') {
      return;
    }

    clearComposerNotice();

    const historyBeforePrompt = state.messages
      .filter(
        (m) =>
          !m.isError &&
          (Boolean(m.content) || (Array.isArray(m.attachments) && m.attachments.length > 0))
      )
      .map(({ role, content, attachments: msgAttachments }) => ({
        role,
        content: content || '',
        ...(Array.isArray(msgAttachments) && msgAttachments.length > 0
          ? { attachments: msgAttachments }
          : {}),
      }));

    const userMsg = {
      role: 'user',
      content: text,
      ...(attachments.length > 0 ? { attachments } : {}),
    };

    state.messages.push(userMsg);
    state.pendingAttachments = [];
    if (els.fileInput) els.fileInput.value = '';
    renderPendingAttachments();
    els.promptInput.value = '';
    autoResizeTextarea();
    await runAssistantTurn(userMsg, historyBeforePrompt);
  }

  async function regenerateLast() {
    if (state.isGenerating || state.messages.length < 2) return;

    // Remove trailing assistant message(s)
    while (
      state.messages.length > 0 &&
      state.messages[state.messages.length - 1].role === 'assistant'
    ) {
      state.messages.pop();
    }

    const lastUser = state.messages[state.messages.length - 1];
    if (!lastUser || lastUser.role !== 'user') return;

    // Rebuild session from history before the last user prompt so it doesn't duplicate
    destroySession();
    const historyBeforePrompt = state.messages
      .slice(0, -1)
      .filter(
        (m) =>
          !m.isError &&
          (Boolean(m.content) || (Array.isArray(m.attachments) && m.attachments.length > 0))
      )
      .map(({ role, content, attachments }) => ({
        role,
        content: content || '',
        ...(Array.isArray(attachments) && attachments.length > 0 ? { attachments } : {}),
      }));

    await runAssistantTurn(lastUser, historyBeforePrompt);
  }

  function setRandomGreeting() {
    const idx = Math.floor(Math.random() * EMPTY_GREETINGS.length);
    els.emptyGreeting.textContent = EMPTY_GREETINGS[idx];
  }

  function startNewChat() {
    if (state.isGenerating && state.abortController) {
      state.abortController.abort();
    }
    destroySession();
    state.messages.forEach((m) => revokeAttachmentUrls(m.attachments));
    state.messages = [];
    clearPendingAttachments();
    clearComposerNotice();
    setRandomGreeting();
    renderAllMessages();
    updateComposerState();
    saveMessages();
    els.promptInput.focus();
  }

  /* ---------------- Event Listeners ---------------- */

  function setSettingsOpen(open) {
    els.settingsPanel.hidden = !open;
    els.settingsBtn.setAttribute('aria-expanded', String(open));
  }

  function bindEvents() {
    els.themeBtn.addEventListener('click', toggleTheme);

    els.settingsBtn.addEventListener('click', () => {
      setSettingsOpen(els.settingsPanel.hidden);
    });

    els.closeSettingsBtn.addEventListener('click', () => setSettingsOpen(false));

    els.settingsPanel.addEventListener('click', (e) => {
      if (e.target === els.settingsPanel) {
        setSettingsOpen(false);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !els.settingsPanel.hidden) {
        setSettingsOpen(false);
      }
    });

    els.exportChatBtn.addEventListener('click', exportChatAsJson);

    els.newChatBtn.addEventListener('click', startNewChat);

    els.attachBtn.addEventListener('click', () => {
      if (!els.attachBtn.disabled) {
        els.fileInput.click();
      }
    });

    els.fileInput.addEventListener('change', async () => {
      if (els.fileInput.files && els.fileInput.files.length > 0) {
        await addFilesToPending(els.fileInput.files);
        els.fileInput.value = '';
      }
    });

    els.promptInput.addEventListener('paste', async (e) => {
      const items = Array.from(e.clipboardData?.items || []);
      const files = items
        .filter((item) => item.kind === 'file')
        .map((item) => item.getAsFile())
        .filter(Boolean);
      if (files.length > 0) {
        e.preventDefault();
        await addFilesToPending(files);
      }
    });

    let dragDepth = 0;
    document.addEventListener('dragenter', (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      dragDepth += 1;
      els.composerWrap.classList.add('is-dragover');
    });

    document.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
    });

    document.addEventListener('dragleave', (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        els.composerWrap.classList.remove('is-dragover');
      }
    });

    document.addEventListener('drop', async (e) => {
      if (!e.dataTransfer?.files?.length) return;
      e.preventDefault();
      dragDepth = 0;
      els.composerWrap.classList.remove('is-dragover');
      if (!state.isGenerating && state.availability !== 'unavailable') {
        await addFilesToPending(e.dataTransfer.files);
      }
    });

    els.settingLang.addEventListener('change', async () => {
      state.settings.lang = els.settingLang.value;
      await saveSettings();
      destroySession();
      await checkAvailability();
    });

    els.settingTemp.addEventListener('input', () => {
      const val = Number(els.settingTemp.value);
      state.settings.temperature = val;
      els.tempValue.textContent = val.toFixed(1);
    });

    els.settingTemp.addEventListener('change', async () => {
      await saveSettings();
      destroySession();
    });

    els.settingTopK.addEventListener('input', () => {
      const val = Number(els.settingTopK.value);
      state.settings.topK = val;
      els.topkValue.textContent = String(val);
    });

    els.settingTopK.addEventListener('change', async () => {
      await saveSettings();
      destroySession();
    });

    els.settingSystem.addEventListener('change', async () => {
      state.settings.systemPrompt = els.settingSystem.value;
      await saveSettings();
      destroySession();
    });

    els.resetSettingsBtn.addEventListener('click', async () => {
      state.settings = {
        lang: DEFAULT_SETTINGS.lang,
        temperature: state.modelParams.defaultTemperature,
        topK: state.modelParams.defaultTopK,
        systemPrompt: '',
      };
      syncSettingsUI();
      await saveSettings();
      destroySession();
      await checkAvailability();
    });

    els.promptInput.addEventListener('input', () => {
      autoResizeTextarea();
      updateComposerState();
    });

    els.promptInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (!els.sendBtn.disabled) {
          sendPrompt(els.promptInput.value);
        }
      }
    });

    els.chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!state.isGenerating) {
        sendPrompt(els.promptInput.value);
      }
    });

    els.sendBtn.addEventListener('click', (e) => {
      if (state.isGenerating && state.abortController) {
        e.preventDefault();
        state.abortController.abort();
      }
    });

    // Delegate code block copy clicks
    els.messages.addEventListener('click', async (e) => {
      const btn = e.target.closest('.code-copy-btn');
      if (!btn) return;
      const block = btn.closest('.code-block');
      const codeEl = block?.querySelector('pre code');
      if (!codeEl) return;
      await navigator.clipboard.writeText(codeEl.textContent || '');
      btn.textContent = 'Copied';
      setTimeout(() => {
        btn.textContent = 'Copy';
      }, 1400);
    });
  }

  /* ---------------- Init ---------------- */

  async function init() {
    const stored = await storageGet([
      STORAGE_KEYS.MESSAGES,
      STORAGE_KEYS.SETTINGS,
      STORAGE_KEYS.THEME,
    ]);

    if (stored[STORAGE_KEYS.THEME]) {
      applyTheme(stored[STORAGE_KEYS.THEME]);
    }

    if (stored[STORAGE_KEYS.SETTINGS]) {
      state.settings = { ...DEFAULT_SETTINGS, ...stored[STORAGE_KEYS.SETTINGS] };
    }

    if (Array.isArray(stored[STORAGE_KEYS.MESSAGES])) {
      state.messages = stored[STORAGE_KEYS.MESSAGES];
    }

    syncSettingsUI();
    setRandomGreeting();
    renderAllMessages();
    bindEvents();
    updateComposerState();
    await checkAvailability();
  }

  init();
})();
