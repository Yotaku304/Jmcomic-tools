/**
 * JMComic tools — browser half.
 *
 * Adds a settings page ("JMComic 工具") with two fields: the account name and
 * the password the downloader uses. The page talks to the Host's
 * `/api/jmcomic-tools/*` routes, which own the credential file; the password
 * never travels back to the browser, so the field shows only whether one is
 * stored.
 *
 * The module is hand-written for the shell's ModuleLoader: the only shared
 * dependency is `react`, which the shell already provides.
 *
 * @module client.js
 */

window.__ModuleLoader__.load({
  // The id must be the package name, not the plugin's short name: client
  // modules look up the factory by package name.
  id: '@yotaku/jmcomic-tools',
  factory: require => {
    const module = { exports: {} };
    const exports = module.exports;
    const React = require('react');
    const { createElement: h, useState, useEffect, useCallback } = React;

    const NS = 'jmcomicToolsAuth';
    const API = '/api/jmcomic-tools';
    const inject = ['slots', 'locale'];

    const TEXT = {
      nav: 'JMComic 工具',
      title: 'JMComic 账号',
      sub: '禁漫账号，下载时使用。设置后分享和会员可见的本子也能下载；不填则匿名下载。',
      'field.username': '账号',
      'field.username.placeholder': '输入禁漫账号',
      'field.password': '密码',
      'field.password.placeholder.set': '密码已保存（留空则保持不变）',
      'field.password.placeholder.empty': '输入禁漫密码',
      'state.loading': '读取中…',
      'state.reload': '重新读取',
      'state.save': '保存',
      'state.saving': '保存中…',
      'state.saved': '已保存。下一次下载就用这个账号。',
      'state.cleared': '已清除。现在匿名下载。',
      'state.nofields': '至少填一个字段。',
      'state.nosave': '没有改动。',
      'state.source.store': '当前来源：设置页',
      'state.source.env': '当前来源：环境变量',
      'state.stored': '已设置账号',
      'state.empty': '尚未设置账号',
      'btn.clear': '清除账号',
      'hint.store': '服务器端凭据文件',
      'hint.security': '密码只保存在本机，只用于向禁漫站点登录。',
    };

    function t(key) {
      return TEXT[key] ?? key;
    }

    // ── 草稿模型 ────────────────────────────────────────────────────────────
    // 表单是受控输入：草稿存在组件里，只有点「保存」才发给 Host。
    function emptyDraft() {
      return { username: '', password: '' };
    }

    /**
     * 把 Host 的 status 回答折进草稿。
     *
     * 账号回填到输入框，密码永远不回填——只告诉界面「有没有」。
     */
    function draftFromStatus(status) {
      return {
        username: typeof status?.username === 'string' ? status.username : '',
        password: '',
      };
    }

    async function api(path, options) {
      const { timeout = 15000, ...rest } = options ?? {};
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      try {
        const res = await fetch(API + path, { ...rest, signal: controller.signal });
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          const why = body && body.error ? body.error : `HTTP ${res.status}`;
          throw new Error(why);
        }
        if (body === null) throw new Error('返回值不是 JSON');
        return body;
      } finally {
        clearTimeout(timer);
      }
    }

    // ── 页面组件 ────────────────────────────────────────────────────────────
    function SettingsPage() {
      const [status, setStatus] = useState(null);
      const [draft, setDraft] = useState(emptyDraft());
      const [loadErr, setLoadErr] = useState(null);
      const [saving, setSaving] = useState(false);
      const [msg, setMsg] = useState(null);
      const [saved, setSaved] = useState(false);

      const load = useCallback(async () => {
        setLoadErr(null);
        setMsg(null);
        try {
          const s = await api('/status');
          setStatus(s);
          setDraft(draftFromStatus(s));
        } catch (err) {
          setLoadErr(err?.message ?? String(err));
        }
      }, []);

      useEffect(() => { load(); }, [load]);

      const save = useCallback(async () => {
        setSaving(true);
        setMsg(null);
        try {
          const d = draft;
          if (d.username === '' && d.password === '' && !status?.username) {
            setMsg({ kind: 'note', text: t('state.nofields') });
            setSaving(false);
            return;
          }
          const body = {};
          if (d.username !== '') body.username = d.username;
          if (d.password !== '') body.password = d.password;
          const s = await api('/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          setStatus(s);
          setDraft(draftFromStatus(s));
          setSaved(true);
          setMsg({ kind: 'ok', text: t('state.saved') });
        } catch (err) {
          setMsg({ kind: 'error', text: err?.message ?? String(err) });
        } finally {
          setSaving(false);
        }
      }, [draft, status]);

      const clear = useCallback(async () => {
        setSaving(true);
        setMsg(null);
        try {
          const s = await api('/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clear: true }),
          });
          setStatus(s);
          setDraft(emptyDraft());
          setSaved(true);
          setMsg({ kind: 'ok', text: t('state.cleared') });
        } catch (err) {
          setMsg({ kind: 'error', text: err?.message ?? String(err) });
        } finally {
          setSaving(false);
        }
      }, []);

      if (loadErr) {
        return h('div', { className: 'jmt_box' },
          h('div', { className: 'jmt_err', role: 'alert' }, loadErr),
          h('div', { className: 'jmt_row' },
            h('button', { className: 'jmt_btn', onClick: load }, t('state.reload'))));
      }

      if (!status) {
        return h('div', { className: 'jmt_box' }, h('div', { className: 'jmt_note' }, t('state.loading')));
      }

      const hasAccount = Boolean(status.username || status.hasPassword);
      const sourceText = status.source === 'store' ? t('state.source.store') : t('state.source.env');

      return h('div', { className: 'jmt_box' },
        h('div', { className: 'jmt_title' }, t('title')),
        h('div', { className: 'jmt_sub' }, t('sub')),

        h('div', { className: 'jmt_field' },
          h('label', { className: 'jmt_label' }, t('field.username')),
          h('input', {
            className: 'jmt_input',
            type: 'text',
            name: 'username',
            autoComplete: 'off',
            placeholder: t('field.username.placeholder'),
            value: draft.username,
            onChange: e => setDraft({ ...draft, username: e.target.value }),
          })),

        h('div', { className: 'jmt_field' },
          h('label', { className: 'jmt_label' }, t('field.password')),
          h('input', {
            className: 'jmt_input',
            type: 'password',
            name: 'password',
            autoComplete: 'new-password',
            placeholder: status.hasPassword
              ? t('field.password.placeholder.set')
              : t('field.password.placeholder.empty'),
            value: draft.password,
            onChange: e => setDraft({ ...draft, password: e.target.value }),
          })),

        h('div', { className: 'jmt_row' },
          h('button', { className: 'jmt_btn jmt_btn_primary', onClick: save, disabled: saving },
            saving ? t('state.saving') : t('state.save')),
          h('button', { className: 'jmt_btn', onClick: clear, disabled: saving || !hasAccount },
            t('btn.clear')),
          saved ? h('span', { className: 'jmt_ok', role: 'status' }, t('state.saved')) : null),

        msg
          ? h('div', {
            className: msg.kind === 'ok' ? 'jmt_ok' : msg.kind === 'error' ? 'jmt_err' : 'jmt_note',
            role: msg.kind === 'error' ? 'alert' : 'status',
          }, msg.text)
          : null,

        h('div', { className: 'jmt_note' },
          hasAccount ? t('state.stored') : t('state.empty'),
          ' · ', sourceText),
        status.storePath
          ? h('div', { className: 'jmt_note' }, t('hint.store') + ': ' + status.storePath)
          : null,
        h('div', { className: 'jmt_note' }, t('hint.security')));
    }

    // ── 样式（只用 --dsw-alias-* 主题变量）───────────────────────────────
    const CSS = `
.jmt_box{display:flex;flex-direction:column;gap:12px;padding:4px 2px;max-width:560px}
.jmt_title{font-size:14px;font-weight:620;color:var(--dsw-alias-label-primary)}
.jmt_sub{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary)}
.jmt_field{display:flex;flex-direction:column;gap:6px}
.jmt_label{font-size:12px;font-weight:560;color:var(--dsw-alias-label-primary)}
.jmt_input{height:32px;padding:0 10px;border-radius:8px;font-size:13px;
  border:1px solid var(--dsw-alias-border-l1);
  background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 80%,transparent);
  color:var(--dsw-alias-label-primary);outline:none}
.jmt_input:focus-visible{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 70%,transparent);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 14%,transparent)}
.jmt_row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.jmt_btn{height:30px;padding:0 14px;border-radius:8px;font-size:12px;font-weight:620;cursor:pointer;
  border:1px solid var(--dsw-alias-border-l1);
  background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 80%,transparent);
  color:var(--dsw-alias-label-primary)}
.jmt_btn:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 100%,transparent)}
.jmt_btn:disabled{opacity:.5;cursor:default}
.jmt_btn_primary{border-color:transparent;color:#fff;
  background:var(--dsw-alias-state-business-primary)}
.jmt_ok{font-size:12px;color:var(--dsw-alias-label-primary)}
.jmt_err{font-size:12px;color:var(--dsw-alias-state-error-primary, #c0392b)}
.jmt_note{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary)}
`;

    // ── 接进 shell ──────────────────────────────────────────────────────────
    function apply(ctx) {
      ctx.effect(() => {
        const style = document.createElement('style');
        style.setAttribute('data-plugin', 'jmcomic-tools');
        style.textContent = CSS;
        document.head.appendChild(style);
        return () => style.remove();
      }, 'jmcomic-tools: styles');

      // A page in the Settings sidebar — the same surface official plugins use.
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'jmcomic-tools',
        order: 44,
        label: () => t('nav'),
        locale: NS,
      }, () => h(SettingsPage)));
    }

    exports.apply = apply;
    exports.inject = inject;
    exports.name = 'jmcomic-tools';
    return module.exports;
  },
});
