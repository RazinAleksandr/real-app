// New chat on the phone's page and in the mobile layout, as in the iPhone app (SPEC.md "Phone navigation"): the message
// comes first; the title is the place, over the keyboard stand the agent with its account, the folder and Start. Each
// opens its list inside the same sheet. The fields and Create are the sidebar form's (useNewChat).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { useApp, visibleSpaces, closeNewForm, openSignIn, machineFor, machineLine } from '../state.js';
import {
  AGENT_NAMES, AGENT_SHORT, AGENT_INSTALL, MOD, accountDetail, accountKind, accountLabel, accountProblem, cx, isSignedOut, matchChat,
  notInstalled, projectTitle, relTime, signsInTerminal, sortProjects, spaceAccount, worktreesOf,
} from '../lib.js';
import { useFocusReturn } from '../focus.js';
import { Spinner, useNow } from './common.jsx';
import { AcceptPermissions, AgentMark, InstallClaude } from './Accounts.jsx';
import { PermissionsField } from './Permissions.jsx';
import { CreateTop, useEsc } from './MobileCreate.jsx';
import { useNewChat, moveNewChat } from './NewAgentForm.jsx';

const folderName = (path) => path.split('/').pop();

export function NewChatScreen() {
  const form = useApp((s) => s.newForm);
  const space = useApp((s) => (form ? s.spaces.find((x) => x.id === form.spaceId) : null));
  if (!form || !space) return null;
  return <NewChat key={`${form.nonce}:${space.id}`} form={form} space={space} />;
}

// iOS puts its keyboard over the page and may move the page under it: the sheet takes the part still in view, so
// Start is never behind the keyboard. (Android's Chrome makes the page itself smaller.)
function useOverKeyboard(ref) {
  useLayoutEffect(() => {
    const view = window.visualViewport;
    if (!view) return undefined;
    const fit = () => {
      const el = ref.current;
      if (!el) return;
      const hidden = view.scale > 1.01 ? 0 : window.innerHeight - view.height;
      const up = hidden > 80; // less is the browser's own bars
      el.classList.toggle('over-keys', up);
      el.style.top = up && view.offsetTop > 0 ? `${view.offsetTop + 10}px` : '';
      el.style.bottom = up ? `${Math.max(0, hidden - view.offsetTop)}px` : '';
    };
    fit();
    view.addEventListener('resize', fit);
    view.addEventListener('scroll', fit);
    return () => {
      view.removeEventListener('resize', fit);
      view.removeEventListener('scroll', fit);
    };
  }, [ref]);
}

function NewChat({ form, space }) {
  const chat = useNewChat(form, space, { keepCopy: false });
  const [page, setPage] = useState(null); // 'place' | 'agent' | 'folder': its list is open
  const [more, setMore] = useState(!!chat.name);
  const sheet = useRef(null);
  const message = useRef(null);
  const title = chat.projectId ? projectTitle(space, chat.projectId) : 'General';
  const machine = useApp((s) => (space.machine ? machineLine(machineFor(space, s)) : ''));
  const back = () => setPage(null);
  useFocusReturn(sheet);
  useOverKeyboard(sheet);
  useEsc(true, page ? back : closeNewForm);
  // The message can be typed at once, also after a list: the caret stands at its end.
  useEffect(() => {
    const el = message.current;
    if (page || !el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [page]);
  const onKey = (e) => {
    if (page || e.key !== 'Enter' || e.nativeEvent.isComposing || !(e.metaKey || e.ctrlKey || e.target.tagName === 'INPUT')) return;
    e.preventDefault();
    e.stopPropagation();
    chat.submit();
  };
  return (
    <div ref={sheet} className="m-switcher m-create m-new-chat" data-page={page || undefined} role="dialog" aria-label="New chat" onKeyDown={onKey}>
      {page === 'place' && (
        <PlacePage
          space={space}
          projectId={chat.projectId || null}
          onBack={back}
          onPick={(spaceId, projectId) => {
            if (spaceId !== space.id) return moveNewChat(form, spaceId, projectId);
            chat.setProjectId(projectId || '');
            back();
          }}
        />
      )}
      {page === 'agent' && <AgentPage space={space} chat={chat} onBack={back} />}
      {page === 'folder' && <FolderPage space={space} chat={chat} onBack={back} />}
      {!page && (
        <>
          <CreateTop
            title={
              <button type="button" className="m-nc-place" data-project={chat.projectId} onClick={() => setPage('place')} aria-label={`New chat in ${title}, ${space.title}`} title="Pick another Space or project">
                <span className="m-nc-place-name">
                  <span>{title}</span>
                  <Icon name="chevronDown" size={12} strokeWidth={2} />
                </span>
                <span className="m-create-sub">{[space.title, machine].filter(Boolean).join(' · ')}</span>
              </button>
            }
            onCancel={closeNewForm}
            action={
              <button type="button" className={cx('m-round m-nc-more', more && 'on')} aria-label="Name and permissions" title="Name and permissions" aria-expanded={more} onClick={() => setMore(!more)}>
                <Icon name="more" size={19} strokeWidth={1.4} />
              </button>
            }
          />
          <div className="new-form m-nc-form">
            {more && (
              <div className="m-nc-options">
                <label className="nf-field">
                  <span className="nf-label">Name</span>
                  <input className="input nf-name" placeholder="The agent names it" value={chat.name} onChange={(e) => chat.setName(e.target.value)} spellCheck={false} autoComplete="off" />
                </label>
                <PermissionsField kind={chat.agentKind} info={chat.permissionsInfo} value={chat.permissions} onChange={chat.pickPermissions} />
              </div>
            )}
            <textarea ref={message} className="nf-prompt" aria-label="What should it do?" placeholder="What should it do?" value={chat.prompt} onChange={(e) => chat.setPrompt(e.target.value)} />
            <Notices space={space} chat={chat} />
            <div className="m-nc-bar">
              <AgentButton space={space} chat={chat} onClick={() => setPage('agent')} />
              <FolderButton chat={chat} space={space} onClick={() => setPage('folder')} />
              <button type="button" className="btn primary m-nc-start" aria-label="Start" title={`Start (${MOD}Enter)`} onClick={chat.submit} disabled={chat.busy || chat.missingCli(chat.agentKind)}>
                {chat.busy ? <Spinner size={14} /> : <Icon name="arrowUp" size={19} strokeWidth={2} />}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

const CODEX_OUTSIDE = "Codex won't read the repository's AGENTS.md here.";

// What stands in the way of an answer, over the buttons, with what to do about it.
function Notices({ space, chat }) {
  const all = useApp((s) => s.accounts);
  const acc = accountOf(space, chat, all);
  const others = chat.permissionsInfo?.modes.length > 1 && chat.permissions && chat.permissions !== chat.permissionsInfo.mode;
  const list = [
    chat.missingCli('claude') && <InstallClaude key="install" machine={chat.machine} />,
    isSignedOut(acc) && (
      <p key="out" className="nf-account signed-out">
        <span className="nf-account-out">
          {AGENT_NAMES[chat.agentKind]}: {accountProblem(acc)?.toLowerCase()} ·
        </span>
        <button type="button" className="link" onClick={() => openSignIn(space.id, acc.id)}>
          Sign in
        </button>
      </p>
    ),
    signsInTerminal(acc) && acc.loggedIn === false && (
      <p key="setup" className="nf-account signed-out">
        {accountProblem(acc)}. It asks in the terminal.
      </p>
    ),
    chat.outside && chat.agentKind === 'codex' && <p key="codex" className="nf-note">{CODEX_OUTSIDE}</p>,
    others && <p key="permissions" className="nf-note m-nc-permissions">{{ ask: 'Asks before edits and commands', auto: 'Asks when risky', full: 'Full Access: never asks' }[chat.permissions]}, in this chat</p>,
    chat.toAccept && <AcceptPermissions key="accept" machine={chat.machine} where={chat.toAccept.where} command={chat.toAccept.command} />,
  ].filter(Boolean);
  const end = useRef(null);
  useEffect(() => {
    if (chat.toAccept) end.current?.scrollIntoView({ block: 'nearest' });
  }, [chat.toAccept]);
  return list.length > 0 && <div className="m-nc-notices">{list}<span ref={end} /></div>;
}

// The accounts one agent can start on here: the Space's own first. Another computer's are not known here.
function accountsOf(space, kind, all) {
  const own = spaceAccount(space, kind);
  if (!own) return [];
  const listed = space.machine ? [] : (all || []).filter((a) => accountKind(a) === kind);
  return [listed.find((a) => a.id === own.id) || own, ...listed.filter((a) => a.id !== own.id && !notInstalled(a))];
}
const accountOf = (space, chat, all) => accountsOf(space, chat.agentKind, all).find((a) => a.id === chat.account) || spaceAccount(space, chat.agentKind);

function BarButton({ icon, label, title, sub, warn, disabled, onClick, ...rest }) {
  return (
    <button type="button" className="m-nc-btn" aria-label={`${label}: ${title}${sub ? `, ${sub}` : ''}`} disabled={disabled} onClick={onClick} {...rest}>
      <span className="m-nc-icon">{icon}</span>
      <span className="m-nc-text">
        <span className="m-nc-title">{title}</span>
        {sub && <span className={cx('m-nc-sub', warn && 'warn')}>{sub}</span>}
      </span>
    </button>
  );
}

function AgentButton({ space, chat, onClick }) {
  const all = useApp((s) => s.accounts);
  const kind = chat.agentKind;
  const acc = accountOf(space, chat, all);
  const problem = accountProblem(acc);
  const short = notInstalled(acc) ? 'Not installed' : isSignedOut(acc) ? 'Not signed in' : signsInTerminal(acc) && acc.loggedIn === false ? 'Not set up' : null;
  return <BarButton icon={<AgentMark kind={kind} />} label="Agent" title={AGENT_NAMES[kind]} sub={short || accountLabel(acc)} warn={!!problem} data-agent={kind} data-account={acc?.id} onClick={onClick} />;
}

// The folder's name for people, and under it which one that is.
function folderLabel(chat, space) {
  const { effectiveRunIn: at, project, copies, checkout } = chat;
  if (at === 'root') return ['Space folder', space.root ? folderName(space.root) : ''];
  if (at === 'project') return ['Project folder', project?.path ? folderName(project.path) : chat.projectId];
  if (checkout === copies[0]?.path) return ['Main copy', folderName(checkout)];
  return [folderName(checkout), copies.find((c) => c.path === checkout)?.branch || 'Worktree'];
}
function FolderButton({ space, chat, onClick }) {
  const [title, sub] = folderLabel(chat, space);
  // General always runs in the Space's folder
  return <BarButton icon={<Icon name="folder" size={18} strokeWidth={1.3} />} label="Runs in" title={title} sub={sub} disabled={!chat.projectId} data-folder={chat.checkout || chat.effectiveRunIn} onClick={onClick} />;
}

// A list over the form: Back, its title, the rows; a tap picks and goes back.
function Page({ title, onBack, search, children }) {
  const first = useRef(null);
  useEffect(() => first.current?.focus({ preventScroll: true }), []);
  return (
    <>
      <header className="m-create-top">
        <button ref={first} type="button" className="m-round m-nc-back" aria-label="Back" title="Back" onClick={onBack} data-back="">
          <Icon name="back" size={19} strokeWidth={1.6} />
        </button>
        <div className="m-create-title">{title}</div>
        <span className="m-create-gap" />
      </header>
      {search && (
        <label className="m-find">
          <Icon name="search" size={15} strokeWidth={1.5} />
          <input value={search.value} onChange={(e) => search.set(e.target.value)} placeholder={search.label} aria-label={search.label} autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="search" />
        </label>
      )}
      <div className="m-create-body m-nc-list">{children}</div>
    </>
  );
}

function Group({ title, hint, children }) {
  return (
    <div className="m-group">
      {title && <div className="m-section">{title}</div>}
      <div className="m-card">{children}</div>
      {hint && <p className="m-create-hint">{hint}</p>}
    </div>
  );
}

function Row({ icon, title, sub, side, warn, on, onClick, disabled, ...rest }) {
  return (
    <button type="button" role="radio" aria-checked={on} className="m-nc-row" onClick={onClick} disabled={disabled} {...rest}>
      {icon && <span className="m-nc-icon">{icon}</span>}
      <span className="m-nc-text">
        <span className="m-nc-title">{title}</span>
        {sub && <span className={cx('m-nc-sub', warn && 'warn')}>{sub}</span>}
      </span>
      {side && <span className="m-nc-side">{side}</span>}
      <Icon name="check" size={16} strokeWidth={1.8} className={cx('m-nc-check', !on && 'off')} />
    </button>
  );
}

// Where the chat goes: a Space's projects in the order of its own screen, General last; the search looks in every Space.
function PlacePage({ space, projectId, onPick, onBack }) {
  const s = useApp((x) => x);
  const [shown, setShown] = useState(space.id);
  const [query, setQuery] = useState('');
  const now = useNow();
  const spaces = visibleSpaces(s).filter((x) => !x.virtual);
  const q = query.trim();
  const places = (sp) => {
    const items = (pid) => s.agents.filter((a) => a.spaceId === sp.id && (a.projectId || null) === pid && !a.archived);
    const projects = sp.projects.map((p) => ({ pid: p.id, title: projectTitle(sp, p.id), items: items(p.id) }));
    return [...sortProjects(projects, s.projectSort.phone), { pid: null, title: 'General', items: items(null) }];
  };
  const rows = (sp) =>
    places(sp)
      .filter((p) => !q || matchChat(q, [p.title, sp.title], []) > 0)
      .map((p) => (
        <Row
          key={p.pid ?? '(general)'}
          icon={<Icon name={p.pid ? 'folder' : 'tray'} size={20} strokeWidth={1.3} />}
          title={p.title}
          sub={p.pid ? '' : 'Not about one project'}
          side={p.items.length ? relTime(Math.max(...p.items.map((a) => a.lastActive || 0)), now) : ''}
          on={sp.id === space.id && p.pid === projectId}
          data-project={p.pid ?? ''}
          onClick={() => onPick(sp.id, p.pid)}
        />
      ));
  const found = q ? spaces.map((sp) => [sp, rows(sp)]).filter(([, r]) => r.length) : [];
  return (
    <Page title="New Chat In" onBack={onBack} search={{ value: query, set: setQuery, label: 'Find a project' }}>
      {!q && spaces.length > 1 && (
        <div className="m-chips" role="tablist" aria-label="Space">
          {spaces.map((sp) => (
            <button key={sp.id} type="button" role="tab" aria-selected={sp.id === shown} className={cx('m-chip', sp.id === shown && 'on')} data-space={sp.id} onClick={() => setShown(sp.id)}>
              <span className="m-chip-name">{sp.title}</span>
            </button>
          ))}
        </div>
      )}
      {!q && <Group>{rows(spaces.find((x) => x.id === shown) || space)}</Group>}
      {found.map(([sp, r]) => (
        <Group key={sp.id} title={sp.title}>
          {r}
        </Group>
      ))}
      {q && !found.length && <div className="m-empty">No project has “{q}” in its name.</div>}
    </Page>
  );
}

// The agents of this computer. One with several accounts lists them: another than the Space's is for this chat only.
function AgentPage({ space, chat, onBack }) {
  const all = useApp((s) => s.accounts);
  const pick = (kind, id) => {
    chat.pickAgent(kind);
    if (id) chat.pickAccount(id, kind);
    onBack();
  };
  const sets = chat.kinds.map((kind) => [kind, accountsOf(space, kind, all)]);
  const row = (kind, a, several) => {
    const missing = chat.missingCli(kind);
    const problem = accountProblem(a);
    return (
      <Row
        key={`${kind}:${a?.id}`}
        icon={<AgentMark kind={kind} />}
        title={several ? accountLabel(a) : AGENT_NAMES[kind]}
        sub={missing && kind !== 'claude' ? `Install: ${AGENT_INSTALL[kind]}` : problem || (several ? [accountDetail(a), a.id === spaceAccount(space, kind)?.id && `${space.title}'s`].filter(Boolean).join(' · ') : accountLabel(a))}
        warn={!!problem}
        disabled={missing}
        on={kind === chat.agentKind && (!several || a?.id === chat.account)}
        data-agent={kind}
        data-account={a?.id}
        onClick={() => pick(kind, a?.id)}
      />
    );
  };
  const many = sets.filter(([, l]) => l.length > 1);
  const single = sets.filter(([, l]) => l.length < 2);
  return (
    <Page title="Agent" onBack={onBack}>
      {many.map(([kind, l]) => (
        <Group key={kind} title={AGENT_NAMES[kind]} hint={`Another account is for this chat only. New ${AGENT_SHORT[kind]} chats in ${space.title} go on starting on its own.`}>
          {l.map((a) => row(kind, a, true))}
        </Group>
      ))}
      {single.length > 0 && <Group title={many.length ? 'Other Agents' : ''}>{single.map(([kind, [a]]) => row(kind, a, false))}</Group>}
    </Page>
  );
}

// The folders a chat can run in, each with what it means, then the project's worktrees: the ones used last first, with
// a search when there are many. A worktree is for this chat only: the next one starts in the main copy again.
function FolderPage({ space, chat, onBack }) {
  const agents = useApp((s) => s.agents);
  const [query, setQuery] = useState('');
  const now = useNow();
  const { project, copies, effectiveRunIn: at, checkout } = chat;
  const codex = chat.agentKind === 'codex';
  const trees = worktreesOf(project, agents);
  const q = query.trim();
  const found = q ? trees.filter((t) => matchChat(q, [folderName(t.path), t.branch || ''], []) > 0) : trees;
  const pick = (value) => {
    chat.choose(value);
    onBack();
  };
  const folder = (name) => <Icon name={name} size={20} strokeWidth={1.3} />;
  const main = copies[0]?.path;
  return (
    <Page title="Runs In" onBack={onBack} search={trees.length > 6 ? { value: query, set: setQuery, label: 'Find a worktree or branch' } : null}>
      {!q && (
        <Group>
          {main && <Row icon={folder('home')} title="Main copy" sub="The repository itself, with its instructions for agents." on={checkout === main} data-folder={main} onClick={() => pick(main)} />}
          {main !== project?.path && (
            <Row
              icon={folder('folder')}
              title="Project folder"
              sub={!main ? "The agent sees this project's files." : `Holds all the copies, for work across them.${codex ? ` ${CODEX_OUTSIDE}` : ''}`}
              on={at === 'project'}
              data-folder="project"
              onClick={() => pick('project')}
            />
          )}
          <Row icon={folder('layers')} title="Space folder" sub={`For work across projects.${main && codex ? ` ${CODEX_OUTSIDE}` : ''}`} on={at === 'root'} data-folder="root" onClick={() => pick('root')} />
        </Group>
      )}
      {found.length > 0 && (
        <Group title={q ? 'Worktrees' : `Worktrees · ${trees.length}`} hint={q ? '' : 'Copies of the repository on their own branches. A worktree is picked for this chat only.'}>
          {found.map((t) => (
            <Row
              key={t.path}
              icon={folder('branch')}
              title={folderName(t.path)}
              sub={t.branch || ''}
              side={t.lastUsed ? relTime(t.lastUsed, now) : ''}
              on={checkout === t.path}
              data-folder={t.path}
              onClick={() => pick(t.path)}
            />
          ))}
        </Group>
      )}
      {q && !found.length && <div className="m-empty">No worktree or branch matches “{q}”.</div>}
    </Page>
  );
}
