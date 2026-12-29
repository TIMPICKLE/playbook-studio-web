# AI feature guide

[简体中文](AI_GUIDE.md) · **English** · [Back to README](../README.en.md)

To try editing a play, [start without an API key](#try-it-without-an-api-key). The board assistant can adjust players, alignments and routes on your current diagram. To compare an offense and a defense, see [matchup analysis](#matchup-analysis-facts-before-scenarios).

This guide describes the current repository implementation. The version available online depends on the actual deployment.

## Coach a play with the assistant

Open **AI** from the desktop editor or the film room, using the same model connection. Try “Open the film room, freeze at release, compare H and Y, and tell me who is deeper.” Then ask “Pin that frame, rewind to 1.0 second and compare the gap.” The assistant can discover the available events and player IDs, select players, seek, change speed or theme, pin a reference and return to the editor. Tool results report the actual time, ball phase and designed depth.

For a lesson, ask it to add a freeze-frame question, enter an answer and save the lesson on this device. You can change the question, remove a stop, advance or reveal the answer in the same conversation. Viewing a frame and authoring private lessons leave the team play and its undo history intact. Model requests use your configured provider. [Film commands and receipts](COACH_FILM_COMMANDS.md) · [Practice plays and lessons](COACH_FILM_PILOT.md)

## Design and review from Home

The **AI play designer** uses the board assistant’s tool workflow. Check format, side and formation, then generate. Rehearse the whole team, ask for changes or go back one version. Only **Save as new play** adds the draft to your playbook. Retry a failed request with the same prompt. Save any draft you want to keep before leaving.

The designer gives the model the draft, request and recent conversation. Its tools have no access to your team roster or other plays. Generating or refining a draft can incur provider charges. Local examples, rehearsal and local review work without a model. When editing an existing play the regular board assistant retains its workspace context.

Use **Jump to a moment** to freeze the preview at a measured gap, pass or route endpoint. **Ask AI with this data** adds the observation to your existing prompt. Check the text before sending. Filters and sync updates within the same book preserve the Home prompt. Switching accounts or playbooks clears it.

Update the frontend and Worker together. Cloud designs require edit access to the dedicated `POST /api/workspaces/:id/play-design` endpoint. If a server lacks this endpoint, the client stops without retrying through the workspace assistant.

**AI review** measures spacing along the rehearsal paths. Choose a moment to inspect the field. The follow-up action prepares an editable prompt. Before sending, check whether the review refers to the current play or an unapplied preview.

Only the 11-player grid is calibrated in yards. Other formats show spacing as a percentage of diagram width and describe positions relative to the line of scrimmage. A shared route's endpoint depth on a calibrated diagram can differ from the requested break depth.

## Choose the entry point

| Your goal | Where to open it | API key required? |
|---|---|---|
| Design a new play | Home → **Start designing** | Required for generation. Local examples are free of model calls. |
| Inspect spacing, release and route timing | Play card → **AI review** | Only to send a follow-up |
| Check routes, count linebackers, add a defense or swap routes | Open an editable play → **AI assistant** in the mobile bottom bar or desktop sidebar | [These short requests](#try-it-without-an-api-key) run without a key |
| Describe a team-specific alignment, manage plays or export | In the same assistant, specify what to change and what to keep | Required when the assistant calls a model |
| Inspect diagram facts and coaching references | Editor → **AI assistant → Professional analysis** | No |
| Reconstruct plays from images or PDFs | **Import → Choose images or PDF** | Yes, with a vision model |
| Generate conditional offense-versus-defense scenarios | The same analysis page → model settings → **Analyze matchup** | Yes |

Start with the [no-sign-in demo](https://playbook-studio-tim.kind-wolf-6204.chatgpt.site/editor/local) (or the [GitHub Pages mirror](https://timpickle.github.io/playbook-studio-web/)), which uses browser-local data and sample matchups. Use the [cloud editor](https://playbook-studio-tim.kind-wolf-6204.chatgpt.site/editor/) for shared team playbooks.

## 5v5 flag football and AI

Create a **5v5 flag football** offense. In the regular board assistant, send `Add defense Flag 5 Man` or `Add defense 1-2-2`. The second request places one rusher, two underneath and two deep. With a model connected, you can also ask “Create a five-player flag Trips offense” or “Have center C run a receiving route.”

Flag analysis currently excludes the built-in eleven-player coaching corpus that has not been adapted. Import your own flag knowledge pack to supplement diagram analysis. Supply event-specific rush, QB-running and field-distance rules; matching a flag play against an eleven-player formation produces a format warning.

On a five-player diagram, “Add a 4-3 defense” prompts you to check the count and offers five-player options. To work with eleven players, open or create an eleven-player play. Madden supplies eleven-player plays. Changing the default count does not convert existing plays. See the [flag workflow](USER_GUIDE.en.md#5v5-flag-football).

## Connect a model

Open **AI assistant → Model settings**. Choose the provider and API format, enter your model ID and API key, then select **Done**. Preset providers do not require a URL.

| Provider | Available API formats |
|---|---|
| DeepSeek | OpenAI Chat Completions, Anthropic Messages |
| Anthropic / Claude | Anthropic Messages |
| OpenAI | OpenAI Chat Completions, OpenAI Responses |
| OpenRouter | OpenAI Chat Completions, OpenAI Responses |
| Custom compatible service | All three formats; enter a custom HTTPS address |

The board assistant and cloud matchup analysis call tools. Choose a model that **supports tool calls through the selected API format**. No-sign-in matchup analysis remains a single request, but still requires the requested structured analysis result. Protocol support does not establish that every provider model supports that format or the required capabilities.

> **How do I check the connection?** Compare the prefilled ID with the models available to your account. **Model ready** means the connection fields are filled in. To test access, try [describing a specific alignment](#use-your-own-formations-and-routes) on a sample play. Check the model’s preview and choose **Discard**. The local examples run without contacting your provider, so they cannot validate a key.

### Entering a custom address

Enter an HTTPS base URL or paste a complete endpoint. The application retains the existing path prefix and only appends or replaces the final protocol suffix:

| API format | Custom-address suffix | With base `https://gateway.example/team/v1` |
|---|---|---|
| OpenAI Chat Completions | `/chat/completions` | `https://gateway.example/team/v1/chat/completions` |
| Anthropic Messages | `/messages` | `https://gateway.example/team/v1/messages` |
| OpenAI Responses | `/responses` | `https://gateway.example/team/v1/responses` |

For example, paste the full Chat Completions endpoint above, then choose Messages: the endpoint becomes `/team/v1/messages` under the same host. The application **does not add `/v1` automatically**. Include `/v1`, `/api` or another gateway prefix if your service requires it. URLs must not contain credentials, query parameters or fragments; use the standard HTTPS port.

The no-sign-in version calls providers, including custom services, from the browser. The service must allow browser cross-origin requests (CORS). Cloud calls go through the server; an administrator must first allow a custom host, and local or internal addresses are unavailable. A selectable configuration does not establish browser connectivity or cloud host authorization.

Some services use the name “Claude Code Messages.” Here this means the **Anthropic Messages API format**, not a Claude Code login, subscription account or local CLI. Use the API service's endpoint, model ID and key.

### Switching formats and credentials

Changing API format within one provider retains the model ID, key and custom address; the actual endpoint is resolved for the new format when sending. Switching providers selects the new provider's default model and format, and clears the key and custom address to avoid reusing another provider's credentials.

The Home play designer, board assistant, matchup analysis and image import share confirmed connection settings. Your browser remembers preferences such as the provider and model. **The key stays in page memory** and is excluded from plays and exports. Re-enter it after reloading the page, switching languages or signing out. Full local deployments also require a key in the browser. The server does not read model keys from `.dev.vars`.

Requests consume your selected provider's credits. The application handles stateless OpenAI Responses history and tool results. You do not need to manage `response_id` or provide a previous response ID.

## Board assistant: from instruction to result

Open an editable play and choose **AI assistant**. On desktop, the assistant shares the right panel with properties and can float over the editor. On phones, open it from the bottom bar. Type a request or use dictation where supported and check the text before sending.

### Try it without an API key

Open the original **Flood** sample with only the offense on the field. In the regular editor, send these requests separately. Leave the edits pending. If **Find a Madden play** is active above the composer, clear it with × first.

1. `Add defense 3-4`. The field shows **Preview · Offense 11 · Defense 11**. You can also choose **Add defense** and select **3–4**.
2. `How many linebackers are there?` The assistant should report **four** and highlight them on the field.
3. `Swap Y and Z routes`. The defense stays in place. Y now runs straight and Z breaks out. Z starts near the sideline, so look for the notice about shortening the route. Player positions and the pass target stay in place.
4. `Show Y and Z routes`. Check the endpoints under **Pending preview**. Neither question adds an edit, so you still have two turns pending.
5. Choose **Preview rehearsal** or **Compare**. The original has zero defenders. Exit comparison to see all eleven in the preview. Select **Apply** to keep both edits. **Undo play edit** reverses them together. If you’re just exploring, select **Discard**.

**Apply** and **Discard** stay above the composer as you scroll. Select the pending count to jump back to the preview. On touch screens, use **See field** and **Back to preview**.

Starting from the original Flood, you can also send `Add defense 3-4, then swap Y and Z routes`. Both changes appear in **one turn**. Send them separately if you want the option to keep just one.

**Want a dry run?** On the original Flood, send `Only simulate: copy Y’s route to H, then swap H and Z routes`. The assistant measures the final routes and notes any steps that shortened a route to fit the field. H runs straight and Z breaks right. The simulation starts from the pending preview if one exists and adds no changes to it.

**Need to pick players?** With no selection or recent pair, send `Swap routes`. Choose two teammates with primary routes or blocks, check the preview and apply when ready.

The requests above run locally. For coaching advice, specific alignments or more complex changes, [connect a model](#connect-a-model) and describe what you want.

After a model-assisted simulation, expand **Check simulated measurements** when available. The board measures route depth from the line of scrimmage and lateral position from the field centerline. A receiver who finishes closer to the middle can still be well to the right.

### Play check

Choose **Check this play** in the board assistant to inspect the current diagram without sending a draft in the input box. You can also type `Check this play`. When edits are pending, it checks the latest preview. Automatic checks appear after the change list. Use the review count in the heading to jump to them. A manual check puts the report first. All checks run locally without a model connection.

**Rehearse a Mesh reception**

1. Open the original **Mesh** sample. Send `Change Y to an 8 yard dig, start later by 4 seconds`. Y already waited 0.2 seconds, so the new start is 4.2. The release and arrival remain at 2 and 3 seconds.
2. Select **Inspect · 3.0 s**. Find the rings around QB and Y. The ball arrives 1.2 seconds before Y starts, still 1.5 yards behind the line. Also check where RB and Y get closest.
3. If the quick throw is intentional, choose **Keep as drawn**. You still decide when to apply. To arrange a catch on the move, choose **Draft adjustment**. The example fills in `Pass to Y, release at 4.2 s, arrive at 5.2 s`. It keeps one second of flight and targets the first second of the route. For a catch after the break, rehearse and choose a later time.
4. Send the draft and check the new catch point. Select **Discard** to end practice without saving. Recheck generated suggestions if the preview changes. Some adjustments draft coaching questions that require a connected model.

![Mesh at the target frame with timing and spacing checks in the right panel](assets/readme/coach-check-en.jpg)

| Drill | Try this on the original sample | Check |
| --- | --- | --- |
| Identify possible pressure | On Nickel Blitz, ask `How many rushers?` | Separate role labels from paths. NB, DE, DT and M cross the line. Confirm the actual assignments |
| Reassign a safety | On Flood add a 3–4, then send `Assign FS to the right deep half` and `Assign FS to the middle deep third` | Only the new linked area remains. Replacing the defense clears linked areas and preserves independent artwork |
| Restore blocking targets | On a 3–4 with targeted blocks, send `Reset defense 4-3` | Choose opponents across pages. On a phone, use **See field** and **Back** to verify the highlights. Choose **Preview matchups** and check the free legs before **Apply**. Undo as one group |
| Check a short slant | On Flood, send `Change X to a 2 yard slant` | The break is at 1.2 yards, the finish at 2. Watch the sideline when moving or swapping. Reposition if a break would disappear |
| Cut after motion | On Flood, send `Y jet motion left, then change Y to an 8 yard dig` | Y starts at the motion endpoint and breaks inside 8 yards from the line |
| Simulate only | On Flood, send `Only simulate swap Y and Z routes, then pass to Y, release at 2.5 s, arrive at 3.5 s` | Check QB → Y, both times and the catch point. The diagram stays unchanged |

**After changing the front.** You can also check for missing block targets on a saved or reopened play. Picks awaiting preview live on this page. When you switch back to a pending edit, preview it again. Matching diagrams restore your picks. If the diagram changed, choose again. Picking an opponent alone does not edit the play.

The check looks at personnel on each drawn side, overlapping alignments, multiple primary assignments, route shape, motion continuity, pass timing, blocking and coverage links. It checks the spacing between timed path segments, verifies positions at closest approach and flags the closest pair below 0.5 yards on an eleven-player field or 1% of the diagram width on other formats. Grid yards are illustrative. A crossing, a partial unit or an early catch may be intentional. These checks cannot establish rules compliance, predict a completion or rule out contact.

### Instructions to try

| Goal | Example instruction | What to inspect |
|---|---|---|
| Explore other defenses | “Add defense” | Pick an option or reply to the formation question with `3-3-5` |
| Specify group sizes | “Add defense 3-3-5” | Three linemen, three linebackers and five defensive backs |
| Assign coverage after aligning the defense | “Add a 3-4 defense, then assign the right safety to the right deep half, then swap Y and Z routes” | On the original Flood, FS drops into the right deep half and Y and Z exchange assignments. One preview and one undo cover all three steps |
| Reset defense | “Reset defense 5-2-4” | Old defenders and their routes are replaced. The offense stays in place |
| Inspect a route | “Show X’s route” | Check X’s current assignment on the diagram |
| Refine the same route | First send `Change X to a 5-yard slant`, then `Change X to a 5-yard post` | X now runs a post with the break still at five yards |
| Swap primary routes | Select two teammates and send “Swap selected routes” | Check the starting points, breaks, timing and any boundary adjustments |
| Add and style a marker | “Add a blue square LB.” | Position, label, color and shape |
| Move a player | “Move the left X three yards outside.” | The intended marker and its attached routes |
| Change a route | “Have the left wide receiver run a 12-yard post.” | Intended player, actual depth, inside break and any field-boundary adjustment |
| Ordered blocks | “Have C block the DT directly ahead, then the LB named Alex.” | Two real targets and their contact order; clarification if ambiguous |
| Group blocks | “Have the OL zone block left.” | Actual participating players, targets and paths |
| Motion followed by a route | “Have Z jet left, then run a flat.” | Motion endpoint, following-route start and timing |
| Pass and timing | “Throw to Y at 2.5 seconds, arriving at 3.5.” | Ball carrier, receiver and times |
| Zones and notes | “Draw a left deep third.” “Label outside release beside X.” | Zone geometry and label; annotation text |
| Play details and geometry | “Rename this play Red Mesh and mirror it.” | Title and all affected mirrored objects |
| Playbook and personnel | “Duplicate this play.” “Save this formation.” “Apply an existing starter group.” | New play, template name or actual matched roster assignments |
| View and layout | “Use a light field and hide yard lines.” “Expand the board and zoom to 150%.” | Device-local view changes, not changed diagram coordinates |
| Rehearsal and history | “Loop rehearsal at half speed.” “Undo the last edit.” | Check the playback speed. For undo, review the named edit and target play before confirming |
| Navigation and filtering | “Switch to the defense playbook.” “Filter for Mesh.” “Open properties.” | Play list, active diagram and panel |
| Catalog search and import | “Find Madden concepts against Cover 3.” | Actual catalog candidates, editability and conditional recommendations |
| Files and printing | “Export SVG.” “Print this play as a wristband.” “Import a local playbook.” | **Continue**, followed by the real browser workflow |

### Convert images & PDFs into editable plays

**Import** offers two paths: load playbook JSON without a model, or open the separate image/PDF dialog with a vision model and API key.

If your current model cannot process images, select **Model settings** to switch to a vision model. Returning to the same playbook preserves your pages, game rules and notes. Images are sent only when you select **Analyze plays**.

From Home or the editor, open **Import → Choose images or PDF**. Pick or drop files (25 MB per file, six pages per batch). No chat attachment is needed. Select game rules or use auto-detection, optionally add instructions, and check **Model settings**. Starting analysis sends page images and crops to the provider and may incur charges.

- **Three visual sources**: Automatically detects **2D playbook/PDF diagrams**, **hand-drawn whiteboard photos**, and **Madden / TV broadcast screenshots**, normalizing attack direction and line of scrimmage (LOS).
- **Factual broadcast reconstruction**: When a TV broadcast or All-22 frame contains no drawn telestrator lines, only visible player alignments are reconstructed (`routes: []`, no fabricated routes); drawn telestrator lines are extracted when present.
- **Review candidates**: Compare each result with its source and check routes and player counts. Invalid plays are excluded. Select uncertain plays explicitly.
- **Atomic undoable import**: Selecting **Import selected** commits all checked plays in one undoable editor transaction; raw image pixels are never persisted into chat history or D1 storage.
- **Choose a model with image input.** Check the model’s capabilities. The app’s DeepSeek preset handles text. Select a vision model to import images.

### Use your own formations and routes

**Start from the numbers.** On an eleven-player play you can use 4–3, 3–4, Nickel or Dime, or enter the counts of linemen, linebackers and defensive backs. Try `Add defense 2-3-2` on a seven-player diagram or `Add defense 3-4-5` on a twelve-player diagram. The three numbers should add up to the players per side. A formation sets starting positions. Assign Cover 2, Cover 3 or other coverage responsibilities separately.

**Use a team template.** If your playbook contains a saved defense named Team Shell for this player count, send `Add defense Team Shell`. If names collide or a suggestion is missing, compare templates under [Add objects → Add defense](USER_GUIDE.en.md#add-or-replace-a-defense). When defenders are present, choose **Preview replacement** or send “Reset defense 3-4.” Applying removes the old defenders and their routes. Recheck any block targets, ball possession or receiver settings that pointed to them.

**Describe specific positions.** With a model connected, try “Add a 3-3-5 defense with two deep safeties and a nickel back over the slot on the right. Keep the offensive routes.” For team-specific terms, include the side, player roles and relative positions. Check the alignment before assigning coverage, pressure or movement.

**Several players share a label.** Try `Show CB routes` on the 3–4 preview. Use the unit, position and primary assignment to choose a player. Look for **Outside** and **Inside** if two players line up on the same side. You can also select a marker on the field, or give a connected model the player’s name, number or relative position.

**Only one player has a route.** Try `Swap Y and H routes` on the original Flood. H has no primary route, so the assistant offers **Copy** or **Move**. Copy keeps Y’s route and adds it to H. Move transfers it to H. When both players have routes, you can swap them directly. To keep the original endpoints, try “Swap Y and Z routes, keep the original landmarks.”

### When changes take effect

| Result | When it takes effect | Undo and next steps |
|---|---|---|
| Diagram objects, details and formations | After **Apply** | Undo the group in one step |
| Create, duplicate or delete plays, or save a formation | Review the list and select **Apply** | Undo the group together. Keep at least one play in the book |
| Ask the assistant to undo, redo or change a drawing in progress | Check the action and affected play, then choose **Apply** | If the drawing or history has changed, verify the intended action again |
| View, layout, navigation and rehearsal controls | When the assistant completes the action | Display preferences leave play coordinates intact |
| Files, printing and dialogs requiring further input | **Continue** opens the workflow | Select a file, confirm import or finish printing there |

To export an edited diagram, apply the changes first, then ask for the export. Check your browser’s downloads after export starts. You can review Madden search results with a preview pending. Apply or discard it before selecting **Add to playbook**.

If you make other edits after applying a proposal, **Undo play edit** may expire. Check the action named by the editor’s **Undo** or **Redo** control.

### Continuous conversation and drafts

**Keep editing the preview.** When adjusting players, formations or routes on the current play, send your next change before applying. Closing the assistant leaves the proposal intact. If a request fails, your earlier preview stays available. **Retry instruction** resends the original request and keeps any new text in the composer.

**Keep only some changes.** Use **Undo last step** to remove the most recent edit. To choose several turns, check the ones to keep and select **Update preview** or **Update and rehearse**. Comparison, playback, checks and application wait for the updated selection. If a later turn uses a player added earlier, keep both. **Discard** drops the whole pending proposal.

**Check another play and come back.** Handle separate requests such as creating or deleting a play before switching. The assistant keeps your diagram edits together. Return to the original play on the same page and select **Preview again**. This checks the entire group against the latest diagram without contacting the model or saving changes. If it succeeds, keep editing or select **Apply**. If there’s a conflict, check what you or a teammate changed, then discard the conflicting proposal and make a fresh request.

**Check which diagram an answer describes.** Open **This play’s conversation** to see each turn’s status. After removing a step, discarding or editing, previous route measurements or player counts may show **Earlier diagram**. Ask again and check for **Current diagram** or **Pending preview**. For repeated labels, check the highlighted player.

**Read the field on a phone.** After a route or personnel query, select **See field**. A short summary stays visible. Choose **Back to answer** to continue, or **Return to check** for a frozen check.

**Before you reload.** The header distinguishes saved play data, unapplied turns, unsent text and matchups awaiting preview. Browsers that support leave prompts let you cancel a reload. Conversations, unsent text and pending proposals live on this page. Changing languages reloads it. To keep an edit, cancel the language switch, return to the corresponding play and apply the changes first.

### Progress checks and process details

The board assistant no longer stops at **six model requests or ten tool calls**, and it has no 90-second total task deadline. Useful queries can continue. After three consecutive rounds without new valid information, it asks the model to conclude from the evidence or clarify. Each model HTTP request and response read still has a 90-second timeout. You can cancel at any time.

Expand **Activity** to review each turn’s board reads, player lookups, preview checks and issues. The panel omits raw tool parameters, provider data and internal model reasoning. If the wrong player is selected, pick a candidate or clarify the position.

## Matchup analysis: facts before scenarios

### What works without a key

Open **AI assistant → Professional analysis** in the editor and choose an offense and a defense from the same playbook. Apply or discard any pending edits first. Without a key, you can inspect local diagram facts and mirror the defense on the overlay without changing the saved play. Send a separate request to generate a model report.

The brief describes visible markers, paths and zones. Drawn blocking lines do not establish a real protection count. A route intersecting a zone does not establish simultaneous arrival.

### Generate an analysis

1. Select offense and defense. Mirror defense to align the diagrams when needed, or choose a player's perspective. Analysis mirroring does not change the original play.
2. Set the coverage assumption: **unknown, Cover 3 spot, Cover 3 Match, variant-unconfirmed Cover 2, Cover 2 Read, or man**. Keep unknown when only safety alignment is visible. Generic Cover 2 is not Cover 2 Read.
3. Add down, distance, field position, confirmed protection or matching rules, and a specific question. Choose real-football or Madden diagram context; a Madden drawing does not establish game-engine behavior.
4. Inspect reference conditions, exceptions, read keys and original sources. Import team material or narrow the reference query when needed.
5. Enter model settings and start the analysis. Use cancel to stop.
6. Read each scenario as an “if”: inspect its observation, possibility, suggested action and missing information. Diagram evidence highlights actual objects; knowledge evidence opens source details.

For example: “Third-and-six, confirmed Cover 3 spot. From Y's perspective on Mesh, who should be observed? Separate visible diagram facts from unconfirmed team rules.” If coverage is not confirmed, describe it as unknown instead.

Changing the plays, coverage, context or knowledge marks the previous report as outdated and cancels related requests. The report and its original diagram snapshot remain available for reference. Connection changes do not change tactical facts, and a failed or canceled replacement does not clear the previous valid report.

### Follow up and use a suggestion

Ask follow-up questions about the selected scenario using the same matchup, version and previous valid answer. Changed tactical input requires a fresh analysis first. Failed follow-ups retain the question; analysis sessions are isolated by playbook.

To edit a play, send a suggestion to the editor. This opens the corresponding offensive play and prepares an assistant prompt; **it does not modify the diagram**. Review and send the instruction, inspect the preview, then apply the complete proposal or selected change groups. Viewers can discuss reports but cannot prepare write proposals.

### Cloud and no-sign-in analysis

| Item | Cloud analysis | No-sign-in analysis demo |
|---|---|---|
| Data | A playbook the current member can read | Browser demo data and sample plays |
| Model flow | Read-only tools inspect context, rules and authorized references | One model request after local retrieval |
| Providers and API formats | The same five provider choices and three formats as the board assistant, listed above | The same choices; direct browser calls depend on the network and CORS |
| References and citations | Only the selected authorized excerpts; citation IDs checked | Shared geometry and citation-ID checks; analysis remains limited |

Removal of the six/ten quota applies to the **board assistant**. Separate cloud matchup analysis still has a per-run budget of at most four model requests and a 90-second total timeout. Cloud AI requests may also encounter short-term frequency protection, and providers impose their own credit or rate limits. These are different from the removed board-assistant query quota.

## Import team knowledge

Open **Professional analysis** and find the references area. Imported packs support matchup analysis; they do not become long-term memory for the board assistant or make reference images editable.

| File | Current handling |
|---|---|
| Markdown / TXT | Text cards created from headings and paragraphs, splitting long passages; coverage and rules are not automatically certified |
| JSON | A validated project knowledge pack, preserving sources, conditions, exceptions, pages, regions and explicit figure associations |
| Selectable-text PDF | Generate JSON with the [local preprocessing tool](ai-analysis/pdf-ingestion.md), then import it |
| Scanned PDF, photo or diagram-only page | Knowledge-pack retrieval does not include automatic OCR; to convert images or PDFs into editable plays, use **Import → Choose images or PDF** |

You can structure a simple `.md` file like this:

```markdown
# Cover 3 spot: confirmed team rules

Applies when: describe the confirmed coverage and offensive concept.

Read key: describe the player or area this position should actually observe.

Exceptions: state the adjustments under which this rule should not be used.
```

Check position labels, negation, read order and numbers before import. For machine-filterable coverage, conditions and figure links, use reviewed structured JSON; see the [knowledge architecture](ai-analysis/knowledge-architecture.md).

Each import is limited to **1,000,000 bytes and 400 cards**. A retrieval uses at most **six excerpts / 24,000 UTF-8 bytes**, rather than sending the complete library. Imports merge and deduplicate. Remove sources or export a JSON backup from the references area.

Knowledge is stored for the **current device, browser and playbook**. It does not sync with cloud playbooks. Export and import it on another device to share it with a teammate. If browser storage is unavailable, an error is shown; that is not a successful save.

Pages and figure regions preserve provenance. **Being on the same page does not establish an association.** Only explicit links connect text and figures. PDF preview PNGs support manual review and are not imported with the JSON or automatically sent to a model. Automatic OCR, image understanding, vector search, reranking and shared cloud knowledge storage are not implemented.

## Interpreting evidence and limitations

- Diagram evidence identifies real objects; knowledge evidence locates a source. Valid citation IDs do not prove source reliability or a model conclusion.
- The 13 built-in bilingual principles have conditions and exceptions. They are not a complete team install; dedicated run-game and Four Verticals material remains incomplete. Missing references lead to limited analysis.
- Static alignment does not prove defensive responsibility, protection assignment, simultaneous arrival or actual read order. Team rules or a coach must supply unknowns.
- Analysis does not predict win probability, EPA, yardage or guaranteed success. Editable paths are schematic geometry, and rehearsal timing needs review.
- Scripted-model tests verify tools, previews and host workflows. They do not establish that every real model will correctly interpret every instruction.

## What is sent to the provider

| Entry point | Possible request data |
|---|---|
| Board assistant | Short requests handled locally make no model call for that turn. Later model requests can include recent conversation, pending diagrams, notes, player names or numbers, and requested details about plays, rosters, formations and personnel groups |
| Independent image/PDF import | Resized/cropped image pixels are sent for that request only and are not stored in chat history or D1 |
| Separate matchup analysis | Selected offensive and defensive diagram objects, coverage assumptions, game context and selected reference excerpts; follow-ups also carry the previous valid report, scenario and question. Complete roster, player names, image pixels and coach notes are excluded by default |
| Opt-in coach notes in analysis | Up to the first 3,000 characters per play in cloud analysis, or 2,000 per play in the no-sign-in demo |

Keys remain in current page memory. The no-sign-in version requests the provider from the browser; the cloud version calls from the server, which receives model configuration and the key for that request. Do not paste keys into instructions or knowledge documents.

## Troubleshooting

| Situation | What to do |
|---|---|
| You want a 3-4 and see only a few choices | On an editable eleven-player offense, send “Add defense 3-4.” If defenders are present, use “Reset defense 3-4.” You can also choose a formation under **Add objects** |
| No key yet, or the model returns 401 | Try the local examples above. For a defense, you can also use **Add objects**. To restore model access, see the HTTP guidance below |
| Multiple players share a label on the same side | Choose by position, primary assignment or number. Check the highlighted player. Add a name or specific position if needed |
| The play is only a source image | Use a reconstructed editable entry or the existing conversion workflow. Opening conversion does not mean all images have been recognized |
| Applying says the play has changed | Select **Preview again** to check the current diagram. If changes conflict, inspect the latest edits, discard the old proposal and make a new request |
| You switched plays and want to continue | Return to the original play on the same page and select **Preview again** to check the entire group. [How to resume or undo edits](#continuous-conversation-and-drafts) |
| Selected groups require an earlier step | Keep the group that creates the target or prerequisite, then update the preview; do not bypass validation |
| The report is marked outdated | Review its original diagram for reference; analyze the current input before following up or preparing edits |
| No references match | Check concept terms, coverage assumptions and query words, or import relevant material. Missing references must not be fabricated |
| A teammate cannot see imported knowledge | Packs are local to a browser and playbook. Export the pack for the teammate to import on their device |
| Incompatible format, or HTTP 400 / 404 | Check API format, the model ID enabled for your account, URL prefix and final endpoint. Custom gateways do not gain `/v1` automatically |
| Network or CORS error | Direct browser calls require provider CORS support; cloud custom hosts require administrator authorization. Check connectivity rather than assuming a selectable configuration is reachable |
| HTTP 401 / 403 | Check the provider, model permission and matching API key; check the allowlist for a cloud custom host |
| HTTP 503 (LangSmith tracing guard) | Local or server host shell sets `LANGCHAIN_TRACING` (even `"false"`), `LANGSMITH_TRACING`, or `OTEL_ENABLED`; unset them and restart the server |
| Timeout or HTTP 429 | Check provider credit, rate limits and the shared cloud rate limit (12 requests per 60s across board assistant and matchup analysis); retry later. These differ from the removed assistant query quota |
| Refusal, truncated output or invalid result format | Empty or incomplete output is not a completed action. Check tool and output support; use a compatible model or simplify the individual request if necessary |
| Digital mode is unavailable on a phone or iPad | Those devices use traditional mode; editing and rehearsal remain available |
| A file or print task says it is ready but has not finished | Select **Continue**, then complete file selection, import confirmation or printing in the real workflow |

## Further reading

- [Agent local deployment & AI setup Skill](../skills/playbook-studio-local-deploy/SKILL.md) · [AI protocol & security reference](../skills/playbook-studio-local-deploy/references/ai-providers-and-protocols.md)
- [Board tool flow and maintenance](BOARD_ASSISTANT.md) · [Shared commands and full feature mapping](EDITOR_COMMAND_ARCHITECTURE.md)
- [UX changes and validation](UX_REDESIGN.md) · [Interaction and design system](UX_DESIGN_SYSTEM.md)
- [Analysis research and evaluation](ai-analysis/README.md) · [Local PDF preprocessing](ai-analysis/pdf-ingestion.md)
- [Multimodal knowledge design](ai-analysis/knowledge-architecture.md) · [Real-model evaluation cases](../evals/board-assistant/README.md)

The engineering documents above are currently in Chinese.
