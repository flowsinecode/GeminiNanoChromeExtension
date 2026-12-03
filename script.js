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

  const els = {
    statusPill: document.getElementById('status-pill'),
    statusText: document.getElementById('status-text'),
    themeBtn: document.getElementById('theme-btn'),
    settingsBtn: document.getElementById('settings-btn'),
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
    chatForm: document.getElementById('chat-form'),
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
        chrome.storage.local.set(items, resolve);
      } else {
        resolve();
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

  function getSessionConfigKey() {
    return JSON.stringify({
      lang: state.settings.lang,
      temperature: state.settings.temperature,
      topK: state.settings.topK,
      systemPrompt: state.settings.systemPrompt,
    });
  }

  /* ---------------- Model Availability ---------------- */

  function normalizeAvailability(raw) {
    if (raw === 'available' || raw === 'readily') return 'available';
    if (raw === 'downloadable' || raw === 'after-download') return 'downloadable';
    if (raw === 'downloading') return 'downloading';
    return 'unavailable';
  }

  function buildLanguageOptions() {
    return {
      expectedInputs: [{ type: 'text', languages: [state.settings.lang] }],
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

  async function ensureSession(historyToReplay = state.messages) {
    const api = getLanguageModelApi();
    if (!api) {
      throw new Error('Chrome Prompt API (LanguageModel) is not available.');
    }

    const configKey = getSessionConfigKey();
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
      if ((msg.role === 'user' || msg.role === 'assistant') && msg.content) {
        initialPrompts.push({ role: msg.role, content: msg.content });
      }
    }

    const createOptions = {
      temperature: Number(state.settings.temperature),
      topK: Number(state.settings.topK),
      ...buildLanguageOptions(),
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
      bubble.textContent = msg.content;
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
  }

  function updateComposerState() {
    if (state.isGenerating) {
      els.sendBtn.disabled = false;
      els.sendBtn.type = 'button';
      els.sendBtn.classList.add('is-stop');
      els.sendBtn.title = 'Stop generating';
      els.sendBtn.setAttribute('aria-label', 'Stop generating');
      return;
    }

    const canSend =
      state.availability !== 'unavailable' &&
      els.promptInput.value.trim().length > 0;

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

  async function saveMessages() {
    const clean = state.messages
      .filter((m) => !m.isError && !m.isStreaming && m.content)
      .map(({ role, content }) => ({ role, content }));
    await storageSet({ [STORAGE_KEYS.MESSAGES]: clean });
  }

  /* ---------------- Prompt Execution ---------------- */

  async function runAssistantTurn(promptText, historyBeforePrompt) {
    state.isGenerating = true;
    state.abortController = new AbortController();
    updateComposerState();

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
      const session = await ensureSession(historyBeforePrompt);
      const stream = session.promptStreaming(promptText, {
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
    if (!text || state.isGenerating || state.availability === 'unavailable') return;

    const historyBeforePrompt = state.messages
      .filter((m) => !m.isError && m.content)
      .map(({ role, content }) => ({ role, content }));

    state.messages.push({ role: 'user', content: text });
    els.promptInput.value = '';
    autoResizeTextarea();
    await runAssistantTurn(text, historyBeforePrompt);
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
      .filter((m) => !m.isError && m.content)
      .map(({ role, content }) => ({ role, content }));

    await runAssistantTurn(lastUser.content, historyBeforePrompt);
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
    state.messages = [];
    setRandomGreeting();
    renderAllMessages();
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

    els.newChatBtn.addEventListener('click', startNewChat);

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
