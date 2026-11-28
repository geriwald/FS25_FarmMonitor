// Helpers for the assistant side panel
// (spec: docs/specs/2026-11-28-assistant-panel-design.md). Pure functions,
// unit-tested with node (tests/js/) and loaded as-is by the dashboard.
(function (root) {
  const GOALS = ['learn', 'machines', 'realism', 'challenge', 'relaxed'];
  const BACKENDS = ['api', 'claude-cli'];
  const MAX_MESSAGES = 40; // must match maxChatMessages on the server
  const DEFAULT_MODEL = 'claude-sonnet-5-5'; // must match defaultModel on the server

  // Body of POST /api/assistant/chat: the history plus the new question,
  // trimmed to the last MAX_MESSAGES turns, starting on a user turn.
  function requestBody(history, question) {
    const text = (question || '').trim();
    if (!text) return null;
    let messages = [...(history || []), { role: 'user', text }];
    if (messages.length > MAX_MESSAGES) messages = messages.slice(-MAX_MESSAGES);
    while (messages.length > 1 && messages[0].role !== 'user') messages = messages.slice(1);
    return { messages };
  }

  // The assistant part of settings.json from the Settings form. The API key
  // is sent only when the player typed a new one; clearKey removes it.
  function settingsPatch(form) {
    const patch = {
      backend: BACKENDS.includes(form.backend) ? form.backend : '',
      model: (form.model || '').trim(),
      goal: GOALS.includes(form.goal) ? form.goal : 'learn',
      goalNote: (form.goalNote || '').trim(),
    };
    const key = (form.apiKey || '').trim();
    if (form.clearKey) patch.apiKey = '';
    else if (key) patch.apiKey = key;
    return patch;
  }

  function errorKey(status) {
    switch (status) {
      case 409: return 'assistant.errNotConfigured';
      case 403: return 'assistant.errLocalOnly';
      case 504: return 'assistant.errTimeout';
      case 0: return 'assistant.errNetwork';
      default: return 'assistant.errBackend';
    }
  }

  const api = { GOALS, BACKENDS, MAX_MESSAGES, DEFAULT_MODEL, requestBody, settingsPatch, errorKey };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AssistantPanel = api;
})(this);
