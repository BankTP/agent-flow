# Agent Flow

Hands work between Claude, Codex, CodeArts and OpenAI-style APIs. It runs in the background on a Mac, and you control it from the Agent Flow app.

## How it works

Agent Flow is a small local server. It starts AI programs as separate processes, passes text between them and saves everything as files. The window only shows what the server is doing, so work goes on after you close it.

```mermaid
flowchart TB
  W["Agent Flow window<br>(Swift, shows a web page)"]
  subgraph S["Background service (Node.js, no extra packages)"]
    E["Engine<br>runs the boxes"]
    L["Lead<br>splits and checks work"]
    C["Connections<br>accounts, keys, cost"]
    D["Store<br>plain files"]
  end
  W <-->|"HTTP and live events on 127.0.0.1:4317"| S
  E -->|one process per job| A["Claude Code, Codex, CodeArts"]
  E -->|one process per job| K["Built-in worker<br>OpenAI and compatible APIs"]
  A --> P["Your project folder"]
  K --> P
  D --- F[("data/")]
  C --- H[("macOS Keychain")]
```

### The parts

| Part | Where | What it does |
|---|---|---|
| Window | `mac/window.swift` | A native frame around the page. It starts the service if it is not running |
| Screen | `public/` | Chat, team editor, runs, memory and connections. It sends your actions to the service and receives live updates |
| Server | `server.mjs` | Serves the page and the API on this Mac only |
| Engine | `lib/engine.mjs` | Decides which box can start, builds its prompt, runs it and saves the result |
| Lead | `lib/boss.mjs` | Tells the lead how to work, and turns its orders into jobs |
| Adapters | `lib/agents.mjs` | Knows how to start each program and read its output |
| Worker | `lib/worker.mjs`, `lib/files.mjs` | Talks to OpenAI-style APIs and gives them file tools limited to the project folder |
| Connections | `lib/logins.mjs` | Accounts, API keys, limits and spending |
| Store | `lib/store.mjs` | Projects, teams, runs and memory as files |

### When you send a message in Chat

```mermaid
sequenceDiagram
  participant You
  participant Service
  participant Lead
  participant Team as Team boxes
  You->>Service: message
  Service->>Service: save a new run to disk
  Service->>Lead: your message, the team, project rules and memory
  alt a simple question
    Lead-->>You: answer
  else work to do
    Lead->>Service: orders, one for each job
    Service->>Team: job, role instructions, memory, earlier results
    Team-->>Service: result, or a question for you
    Service->>Lead: results
    Lead-->>You: report, or more orders
  end
```

The lead writes its orders as text in a set format (`<assign>`), and the service turns each one into a job. It can give out up to 8 jobs at a time and order more up to 5 times. If an order is malformed, the lead gets one chance to correct it.

**Run flow** works without the lead. Each box starts when the boxes before it are done, and receives their results.

### Rules the engine follows

- Agents never talk to each other directly. The service passes their results on. Boxes in one project also see the same files.
- Jobs that do not depend on each other run at the same time. A box that can edit files runs alone.
- A question from an agent (`<ask>`) pauses its box until you answer, and the Mac shows a notification.
- A fact an agent wants to keep (`<remember>`) is added to the project memory.
- Every change of state is written to disk, so a run can be picked up after a restart.
- A job is stopped after 30 minutes.

### Words used in the app

A **workspace** is a group of projects. A **project** has its own folder, team, runs and memory. A **connection** is an account or service, an **agent** is a named worker that uses one, and a **box** is a role in the team.

### Limits

- Everything depends on this Mac being awake and logged in.
- If one of the programs changes its commands or output, its adapter in `lib/agents.mjs` has to be updated.
- The app runs on your Mac, but the models do not, unless you connect a local one. Prompts and the files agents open go to the provider you chose.

## Install or update

You need Node.js 20 or newer. Double-click `install.command`. The installer creates:

- a background service that starts when you log in (`~/Library/LaunchAgents/local.agent-flow.plist`)
- the app `~/Applications/Agent Flow.app`, with its own window and no Chrome. Work goes on after you close it. It is built from `mac/` at install time. After changing files in `mac/`, run `node install.mjs --app`. Changes to the screen in `public/` only need ⌘R.

If you install `codex` or `codearts` later, run `install.command` again so the service finds the new command.
To remove it, run `uninstall.command`. The data in `data/` stays.

The messages of the installer and of the `.command` files are in Thai.

## CodeArts key

CodeArts can work in the background once it has an AK/SK key from Huawei Cloud. Double-click `codearts-key.command` to enter it, or add it under "Connections & agents". The key is kept in the macOS Keychain and given only to the `codearts` command.

## Working in the background

| Event | What happens |
|---|---|
| You close the window | Work goes on |
| You leave the computer idle | The service keeps it from sleeping while there is work |
| You close the lid or choose Sleep | Work pauses. A request in flight may fail, and you can resume it |
| You shut down or log out | Work stops. At the next login, boxes that only read start again by themselves, and boxes that edit files wait for you to resume them |

Projects that use the same folder wait for each other. Runs in different folders go at the same time, up to 3.

## What each box may do

| Source | Read only | Can edit files |
|---|---|---|
| Claude | Only the tools that read and search files | `acceptEdits`: can edit files, and most other commands are refused |
| Codex | `read-only` sandbox | `workspace-write` sandbox |
| CodeArts | `plan` agent | `build` agent with `--auto`, in a sandbox |
| OpenAI and compatible APIs | The app's tools that read and search files | Adds tools that create and edit files in the project folder |

Use folders under git, so you can see and undo changes. What an agent reads, the memory and the results handed on are sent to the provider of that agent.

## Questions back to you

An agent can ask a question at the end of a turn, and its box waits for your answer. Claude, Codex, OpenAI and compatible APIs go on in the same conversation. CodeArts starts the box again with the question and your answer.

## Start a project

Click + Project, choose a folder (or type a new path and the app creates it), pick a team, and start talking to the lead. The screen is in English. Agents answer in the language you type.

## Chat with the lead

The "Chat" tab is the main place to give work. You can keep one conversation going with the lead across jobs. The lead gives work to the boxes in "Team & flow", checks the results, asks for fixes and reports back. For a plain question, the lead answers by itself. You can add messages while the team works, and the lead reads them on its next turn.

Click a job's row to open its details beside the chat, with a link back to where the job was given. When an agent asks with choices, click one, or click "Something else" to type your own. The graph on the left of the chat shows who gave work to whom. Click a point to open its details. You can set the colour of each box in "Team & flow". Use "New chat" when you change the subject or the conversation gets too long.

The lead can read files but not edit them. It can give out work at most 5 times per job, with at most 8 tasks each time. If a box fails, the lead is told and decides what to do. The lines in the flow are used only by "Run flow".

## Edit the team and flow

Changes on the "Team & flow" page are a draft. They take effect when you press Save (or ⌘S). Chat and Run flow use the saved team. Press Discard to drop the draft. The draft is kept on this computer until you save or discard it. "Save as flow" keeps a flow to open later without changing the team.

## Connections

"Connections & agents" holds the accounts and services that do the work. You can name them and have several of each type. Then choose a Source and a Model for each box, agent or the lead. Changing the source starts a new session.

| Type | How to connect | Cost |
|---|---|---|
| Claude account | Sign in from Terminal through Claude Code. Each added account has its own folder in `data/logins` (`CLAUDE_CONFIG_DIR`) | The limits of your plan |
| Codex account | Sign in from Terminal with `codex login` (`CODEX_HOME`) | The limits of your plan |
| OpenAI API | API key | Pay per use |
| Compatible API | Address and key of a service that speaks OpenAI Chat Completions, including a local server | Set by the provider |
| CodeArts key | AK and SK | Set by the provider |

Keys are kept in the macOS Keychain, not in `data/`. The Test button saves, checks the key, lists the models and checks whether the model can use tools. It costs a little.

OpenAI and compatible APIs read, search and edit files through the app's own tools. They can reach only the project folder (and read the project's memory). They cannot open files that usually hold secrets, such as `.env`, or `.git`, and they cannot run commands. Files they read are sent to that provider. Conversations are kept in `data/talks` for 30 days.

The monthly cap is counted from the price per token. The request that reaches the cap is still paid for, and one more may already have been sent, so also set a limit at the provider. The OpenAI prices in the app are from December 2026. You can change them on the connection page.

You can rename or delete any connection. If a box, agent or lead still uses it, the app asks which one takes over. Deleting an "on this computer" entry only removes it from the app. The login and key on the Mac stay, and "Put back" brings it back.

A connection is where the work runs. An agent is a worker you name yourself: a connection, a model and standing instructions. You don't need any agents.

The bottom bar shows what is left of each limit and what you have spent this month. The app never switches accounts by itself when a limit runs out.

## Agents and pools

Set these up under "Connections & agents" at the bottom left. All projects share them. An agent has a name, source, model, standing instructions and the number of jobs it takes at once (1 to 5). Choose it in a box's Source field. A pool is a group of agents. A job goes to the least busy one, and the box waits if all are full. Answers to questions and continued sessions go back to the same agent, which keeps its context and cache. If you delete an agent, boxes that used it keep its connection and model.

## History

The "Runs" tab keeps every job, shown as a chat or as a flow. Prompts, thinking and tools are folded. Click to open them.

| Agent | Prompt | Thinking | Tools | Response |
|---|---|---|---|---|
| Claude | Yes | The summary Claude sends | Yes | Yes |
| Codex | Yes | As far as Codex sends it | Yes | Yes |
| CodeArts | Yes | No | No | Yes |
| OpenAI API | Yes | No | Yes | Yes |
| Compatible API | Yes | If the model sends it | Yes | Yes |

The records are in `data/projects/<id>/runs/` on this computer. They may include the content of files that agents opened.

## Memory

Plain files in `data/projects/<id>/memory/`. Add files from the app or Finder, up to 10 MB each. The app can show text, Markdown, CSV, JSON, images and PDF. Every box reads `memory.md` before it starts, and sees the names of the other files so it can open the ones that matter.

## Sessions

By default every box starts a new session on each run. Boxes on Claude, OpenAI and compatible APIs can choose "Continue the last run" in the Session field. They then go on from the last run that box finished. A new session starts if you rename the box or folder, or if the old session is gone. Longer sessions use more quota per run.

## Data

`data/db.json` holds workspaces, projects and flows. `data/projects/<id>/memory/` is the memory, and `data/projects/<id>/runs/` is the history of each run. Deleted projects move to `data/trash/`.

## Tests

```
node --test test/*.test.mjs
```

The tests use fake commands and never call a real AI.
