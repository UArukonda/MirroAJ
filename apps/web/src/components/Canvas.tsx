import Access from "./Access";
import { useMemo } from "react";
import Voice from "./Voice";
import { targetAt, resolveLine } from "./connector";
import { download } from "./export";
import {
  Layers,
  Download,
  LayoutTemplate,
  Undo2,
  Redo2,
  MessageSquare,
  History,
  Sparkles,
  UserPlus,
  StickyNote,
  Square,
  Circle as CircleIcon,
  Type,
  MoveUpRight,
  Frame,
  X,
  Save,
  RotateCcw,
  Clock,
  ShieldCheck,
  Reply,
  Plus,
  Workflow,
  Group as Cluster,
  ListChecks,
} from "lucide-react";
const tools = {
  sticky: StickyNote,
  rect: Square,
  ellipse: CircleIcon,
  text: Type,
  connector: MoveUpRight,
  frame: Frame,
};
import { endpoints, moveEndpoint } from "./connector";
import InlineEditor from "./InlineEditor";
import {
  Stage,
  Layer,
  Group,
  Rect,
  Text,
  Transformer,
  Ellipse,
  Arrow,
  Circle,
} from "react-konva";
import { useState, useRef, useEffect } from "react";
import type Konva from "konva";
import { connect, api, type BoardObject } from "../sync";
type Props = {
  board: { id: string; role: string; title: string };
  user: string;
};
type Comment = {
  id: string;
  obj: string;
  author: string;
  parent: string;
  body: string;
};
const types = [
  "sticky",
  "rect",
  "ellipse",
  "text",
  "connector",
  "frame",
] as const;
export default function Canvas({ board, user }: Props) {
  const edit = ["editor", "owner"].includes(board.role),
    owner = board.role === "owner";
  const [raw, setItems] = useState<BoardObject[]>([]),
    [ids, select] = useState<string[]>(() =>
      new URLSearchParams(location.hash.slice(1)).getAll("obj"),
    );
  const [size, resize] = useState({ width: innerWidth, height: innerHeight }),
    [status, setStatus] = useState("Connecting");
  const [panel, show] = useState(""),
    [comments, setComments] = useState<Comment[]>([]),
    [versions, setVersions] = useState<
      { id: string; stamp: number; kind?: string }[]
    >([]);
  const [peers, setPeers] = useState<
      Record<string, { name: string; cursor: { x: number; y: number } }>
    >({}),
    [job, setJob] = useState("");
  const ref = useRef<Konva.Stage>(null),
    tr = useRef<Konva.Transformer>(null),
    sync = useRef<ReturnType<typeof connect> | null>(null),
    last = useRef(0);
  const path = "boards/" + board.id + "/";
  const request = (p: string, b?: unknown) => api(path + p, b);
  const [editing, setEditing] = useState<string | null>(null);
  const [preview, setPreview] = useState<BoardObject | null>(null);
  const commitText = useRef<((value: string) => void) | null>(null);
  function begin(id: string) {
    if (!edit || !sync.current) return;
    commitText.current = sync.current.startText(id);
    setEditing(id);
  }
  const items = useMemo(() => {
    const byId = new Map(raw.map((o) => [o.id, o]));
    return raw
      .map((o) => resolveLine(o, byId))
      .sort((a, b) => Number(b.type === "frame") - Number(a.type === "frame"));
  }, [raw]);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  function trackView() {
    const stage = ref.current!;
    const k = stage.scaleX(),
      x = -stage.x() / k,
      y = -stage.y() / k;
    if (
      view.k !== k ||
      Math.abs(x - view.x) * k > 160 ||
      Math.abs(y - view.y) * k > 160
    )
      setView({ x, y, k });
  }
  const visible = useMemo(
    () =>
      items.filter((o) => {
        if (ids.includes(o.id) || o.id === editing) return true;
        const x = (o.x - view.x) * view.k,
          y = (o.y - view.y) * view.k;
        const right = x + o.w * (o.sx ?? 1) * view.k,
          bottom = y + o.h * (o.sy ?? 1) * view.k;
        return (
          Math.min(x, right) < size.width + 320 &&
          Math.max(x, right) > -320 &&
          Math.min(y, bottom) < size.height + 320 &&
          Math.max(y, bottom) > -320
        );
      }),
    [items, view, size, ids, editing],
  );
  const connector =
    ids.length === 1
      ? items.find((o) => o.id === ids[0] && o.type === "connector")
      : undefined;
  const active = editing ? items.find((o) => o.id === editing) : undefined;
  useEffect(() => {
    if (editing && !active) setEditing(null);
  }, [editing, active]);
  const refresh = () =>
    request("comments")
      .then(setComments)
      .catch(() => {});
  useEffect(() => {
    const onResize = () => resize({ width: innerWidth, height: innerHeight });
    window.addEventListener("resize", onResize);
    const s = connect(board.id, user, setItems, setStatus, (m) => {
      if (m.role && m.role !== board.role) location.reload();
      if (m.refresh) refresh();
      if (m.reset) setPeers({});
      if (m.client)
        setPeers((old) => {
          const next = { ...old };
          if (m.leave) delete next[m.client];
          else next[m.client] = m;
          return next;
        });
    });
    sync.current = s;
    refresh();
    return () => {
      s.close();
      window.removeEventListener("resize", onResize);
    };
  }, []);
  useEffect(() => {
    const transformer = tr.current;
    if (!transformer) return;
    const nodes =
      ids.length && !connector
        ? ref.current!.find(".object").filter((n) => ids.includes(n.id()))
        : [];
    transformer.nodes(nodes);
    transformer.forceUpdate();
  }, [ids, items, connector]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        (e.target as HTMLElement)?.closest(
          "input,textarea,select,[contenteditable]",
        )
      )
        return;
      if (e.key === "Escape") {
        select([]);
        show("");
      }
      if (!edit) return;
      if (["Delete", "Backspace"].includes(e.key) && ids.length) {
        e.preventDefault();
        sync.current?.remove(ids);
        select([]);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        sync.current?.undo[e.shiftKey ? "redo" : "undo"]();
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [ids]);
  function center() {
    const s = ref.current!;
    return {
      x: (size.width / 2 - s.x()) / s.scaleX(),
      y: (size.height / 2 - s.y()) / s.scaleY(),
    };
  }
  function add(type: BoardObject["type"], dictated?: string) {
    const { x, y } = center(),
      w = type === "frame" ? 600 : 200,
      h = type === "frame" ? 380 : type === "text" ? 72 : 150;
    const id = crypto.randomUUID();
    sync.current?.add({
      id,
      type,
      x: x - w / 2,
      y: y - h / 2,
      w,
      h,
      text:
        type === "sticky"
          ? dictated || "New note"
          : type === "text"
            ? "Double-click to edit"
            : type === "frame"
              ? "Frame"
              : "",
    });
    select([id]);
  }
  function exportImage() {
    const a = document.createElement("a");
    tr.current?.hide();
    a.href = ref.current!.toDataURL({ pixelRatio: 2 });
    tr.current?.show();
    a.download = "mirro.png";
    a.click();
  }
  function template() {
    const columns = prompt("Enter a template name: retro or journey", "retro");
    if (!columns) return;
    const labels =
      columns === "retro"
        ? ["Went well", "Needs work", "Next steps"]
        : columns === "journey"
          ? ["Discover", "Try", "Adopt", "Return"]
          : [];
    const centerPoint = center();
    const entries = labels.map((text, i): BoardObject => ({
      id: crypto.randomUUID(),
      type: "frame",
      text,
      x: centerPoint.x + (i - labels.length / 2) * 270,
      y: centerPoint.y - 190,
      w: 250,
      h: 380,
    }));
    sync.current?.batch([
      ...entries,
      ...entries.map((f, i): BoardObject => ({
        id: crypto.randomUUID(),
        type: "sticky",
        x: f.x + 25,
        y: f.y + 65,
        w: 200,
        h: 145,
        text: (columns === "retro"
          ? ["One win", "One obstacle", "One experiment"]
          : [
              "How they find us",
              "First impression",
              "First success",
              "Why they return",
            ])[i],
      })),
    ]);
  }
  async function historyList() {
    show("History");
    setVersions(await request("versions"));
  }
  async function comment(parent?: string) {
    if (!ids[0]) return;
    const body = prompt("Comment · use @username to notify someone");
    if (body) await request("comments", { body, parent, obj: ids[0] });
  }
  async function generate(mode: string) {
    const text = mode === "diagram" ? prompt("Describe your diagram") : "";
    if (text === null) return;
    try {
      if (
        mode === "cluster" &&
        !items.some((o) => o.type === "sticky" && ids.includes(o.id))
      ) {
        setJob("Select at least one sticky note first.");
        return;
      }
      setJob("Queued");
      const r = await request("jobs", { mode, ids, prompt: text, ...center() });
      for (let i = 0; i < 245; i++) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const j = await request("jobs/" + r.id);
        setJob(j.status);
        if (mode === "critique" && j.status === "Done") {
          refresh();
          show("Comments");
        }
        if (/Done|Failed/.test(j.status)) return;
      }
      setJob("Timed out");
    } catch (e) {
      setJob(String(e));
    }
  }
  const toggle = (id: string, multi: boolean) =>
    select((prev) =>
      multi
        ? prev.includes(id)
          ? prev.filter((k) => k !== id)
          : [...prev, id]
        : [id],
    );
  return (
    <>
      <header className="top">
        <a href="/">
          <strong>
            <Layers /> Mirro
          </strong>
        </a>
        <b className="board-title">{board.title}</b>
        <button
          title="Export"
          aria-label="Export"
          onClick={() => show("Export")}
        >
          <Download />
        </button>
        {edit && (
          <button title="Template" aria-label="Template" onClick={template}>
            <LayoutTemplate />
          </button>
        )}
        <small className={status === "Live" ? "live" : "waiting"}>
          {status} · {board.role}
        </small>
        {edit && (
          <>
            <button
              title="Undo"
              aria-label="Undo"
              onClick={() => sync.current?.undo.undo()}
            >
              <Undo2 />
            </button>
            <button
              title="Redo"
              aria-label="Redo"
              onClick={() => sync.current?.undo.redo()}
            >
              <Redo2 />
            </button>
          </>
        )}
        <button
          aria-label="Comments"
          title="Comments"
          onClick={() => {
            show("Comments");
            refresh();
          }}
        >
          <MessageSquare />
          <span>Comments ({comments.length})</span>
        </button>
        <button
          title="History"
          aria-label="History"
          onClick={() => historyList().catch(alert)}
        >
          <History />
        </button>
        {edit && (
          <button onClick={() => show("Facilitator")}>
            <Sparkles />
            Facilitate
          </button>
        )}
        {owner && (
          <button className="primary" onClick={() => show("Share")}>
            <UserPlus /> Share
          </button>
        )}
      </header>
      {edit && (
        <nav>
          <Voice add={(text) => add("sticky", text)} />
          {types.map((t) => {
            const Icon = tools[t];
            const title =
              t === "rect"
                ? "Rectangle"
                : t === "sticky"
                  ? "Sticky note"
                  : t[0].toUpperCase() + t.slice(1);
            return (
              <button
                key={t}
                title={title}
                aria-label={title}
                onClick={() => add(t)}
              >
                <Icon />
              </button>
            );
          })}
        </nav>
      )}
      {panel && (
        <aside>
          <header>
            <b>{panel}</b>
            <button title="Close" aria-label="Close" onClick={() => show("")}>
              <X />
            </button>
          </header>
          {panel === "Share" && owner && <Access board={board.id} />}
          {panel === "Export" && (
            <>
              <button onClick={exportImage}>PNG · Current view</button>
              {["svg", "pdf"].map((format) => (
                <button
                  key={format}
                  onClick={() => download(items, format).catch(alert)}
                >
                  {format.toUpperCase()} · Entire board
                </button>
              ))}
            </>
          )}
          {panel === "Comments" &&
            (!ids.length ? (
              <>
                <p>Select an object or open a thread below.</p>
                {comments
                  .filter((c) => !c.parent)
                  .map((c) => (
                    <button key={c.id} onClick={() => select([c.obj])}>
                      {c.author} · {c.body.slice(0, 24)}
                    </button>
                  ))}
              </>
            ) : (
              <>
                {comments
                  .filter((c) => c.obj === ids[0] && !c.parent)
                  .map((c) => (
                    <article key={c.id}>
                      <b>{c.author}</b>
                      <p>{c.body}</p>
                      {comments
                        .filter((r) => r.parent === c.id)
                        .map((r) => (
                          <blockquote key={r.id}>
                            {r.author} · {r.body}
                          </blockquote>
                        ))}
                      {board.role !== "viewer" && (
                        <button onClick={() => comment(c.id).catch(alert)}>
                          <Reply />
                          Reply
                        </button>
                      )}
                    </article>
                  ))}
                {board.role !== "viewer" && (
                  <button onClick={() => comment().catch(alert)}>
                    <Plus />
                    Add comment
                  </button>
                )}
              </>
            ))}
          {panel === "History" && (
            <>
              {edit && (
                <button
                  onClick={() =>
                    request("versions", {}).then(historyList).catch(alert)
                  }
                >
                  <Save />
                  Save version
                </button>
              )}
              {!versions.length && <p>No saved versions yet.</p>}
              {versions.map((v) => (
                <article className="version" key={v.id}>
                  <b>
                    {v.kind === "automatic" ? (
                      <>
                        <ShieldCheck />
                        Before restore · Automatic
                      </>
                    ) : (
                      <>
                        <Clock />
                        {v.kind === "manual" ? "Manual save" : "Saved version"}
                      </>
                    )}
                  </b>
                  <small>{new Date(Number(v.stamp)).toLocaleString()}</small>
                  {owner && (
                    <button
                      onClick={() => {
                        if (confirm("Restore this version for everyone?"))
                          request("restore", { id: v.id })
                            .then(historyList)
                            .catch(alert);
                      }}
                    >
                      <RotateCcw />
                      Restore
                    </button>
                  )}
                </article>
              ))}
            </>
          )}
          {panel === "Facilitator" && (
            <>
              <p>
                Shift-click sticky notes to select a group. Requests send board
                content to the configured provider.
              </p>
              {["cluster", "diagram", "summary", "critique"].map((m) => (
                <button
                  key={m}
                  disabled={/^(Queued|Generating|Waiting|Applying)/.test(job)}
                  onClick={() => generate(m)}
                >
                  {m === "cluster" ? (
                    <Cluster />
                  ) : m === "diagram" ? (
                    <Workflow />
                  ) : (
                    <ListChecks />
                  )}
                  {m}
                </button>
              ))}
              <p role="status">{job}</p>
            </>
          )}
        </aside>
      )}
      <output className="board-count" data-count={items.length}>
        {items.length} objects · {Math.round(view.k * 100)}%
      </output>
      <Stage
        ref={ref}
        {...size}
        onDragMove={(e) => {
          if (e.target === ref.current) trackView();
        }}
        draggable
        onClick={(e) => {
          if (e.target === ref.current) select([]);
        }}
        onMouseMove={() => {
          if (Date.now() - last.current < 50) return;
          last.current = Date.now();
          sync.current?.send({
            cursor: ref.current?.getRelativePointerPosition(),
          });
        }}
        onWheel={(e) => {
          e.evt.preventDefault();
          const s = ref.current!,
            p = s.getPointerPosition(),
            q = s.getRelativePointerPosition();
          if (!p || !q) return;
          const scale = Math.min(
            5,
            Math.max(0.1, s.scaleX() * (e.evt.deltaY < 0 ? 1.1 : 1 / 1.1)),
          );
          s.scale({ x: scale, y: scale });
          s.position({ x: p.x - q.x * scale, y: p.y - q.y * scale });
          trackView();
        }}
      >
        <Layer>
          {useMemo(
            () =>
              visible.map((o) => {
                const { id, w, h, type, text } = o;
                const line = preview?.id === id ? preview : o;
                const stroke = ids.includes(id)
                  ? "#5846ee"
                  : type === "sticky" || type === "text"
                    ? undefined
                    : "#526591";
                return (
                  <Group
                    key={id}
                    name="object"
                    id={id}
                    x={line.x}
                    y={line.y}
                    draggable={edit}
                    onClick={(e) => toggle(id, e.evt.shiftKey)}
                    onTap={() => toggle(id, false)}
                    onDblClick={() => begin(id)}
                    onDblTap={() => begin(id)}
                    onDragMove={(e) => {
                      if (connector?.id === id)
                        setPreview({ ...o, ...e.target.position() });
                    }}
                    onDragEnd={(e) => {
                      setPreview(null);
                      const pos = e.target.position();
                      if (type === "frame") {
                        const dx = pos.x - o.x,
                          dy = pos.y - o.y;
                        const inside = items.filter(
                          (c) =>
                            c.id !== id &&
                            !ids.includes(c.id) &&
                            c.x >= o.x &&
                            c.y >= o.y &&
                            c.x + c.w <= o.x + w &&
                            c.y + c.h <= o.y + h,
                        );
                        sync.current?.move([
                          { id, ...pos },
                          ...inside.map((c) => ({
                            id: c.id,
                            x: c.x + dx,
                            y: c.y + dy,
                          })),
                        ]);
                      } else
                        sync.current?.patch(
                          id,
                          type === "connector"
                            ? { ...pos, from: null, to: null }
                            : pos,
                        );
                    }}
                    onTransformEnd={(e) => {
                      const n = e.target;
                      const min = type === "connector" ? 1 : 50;
                      const width = Math.max(min, w * n.scaleX()),
                        height = Math.max(min, h * n.scaleY());
                      n.scale({ x: 1, y: 1 });
                      sync.current?.patch(id, {
                        ...n.position(),
                        w: width,
                        h: height,
                      });
                    }}
                  >
                    {type === "connector" ? (
                      <Arrow
                        points={[
                          0,
                          0,
                          line.w * (line.sx ?? 1),
                          line.h * (line.sy ?? 1),
                        ]}
                        stroke={stroke}
                        strokeWidth={3}
                        hitStrokeWidth={16}
                        fill="#526591"
                      />
                    ) : type === "ellipse" ? (
                      <Ellipse
                        x={w / 2}
                        y={h / 2}
                        radiusX={w / 2}
                        radiusY={h / 2}
                        fill="#f3deff"
                        stroke={stroke}
                      />
                    ) : (
                      <Rect
                        width={w}
                        height={h}
                        fill={
                          type === "sticky"
                            ? "#ffed9e"
                            : type === "rect"
                              ? "#dceaff"
                              : undefined
                        }
                        cornerRadius={5}
                        stroke={stroke}
                        dash={type === "frame" ? [10, 6] : undefined}
                      />
                    )}
                    {editing !== id && (text || type === "text") && (
                      <Text
                        text={text}
                        width={w}
                        height={type === "frame" ? 40 : h}
                        padding={10}
                        fontSize={18}
                        fill="#252740"
                        listening={type !== "connector"}
                      />
                    )}
                  </Group>
                );
              }),
            [visible, items, preview, ids, editing, edit, connector],
          )}
          {edit && (
            <Transformer
              ref={tr}
              visible={!active}
              rotateEnabled={false}
              flipEnabled={false}
              keepRatio={false}
              ignoreStroke
            />
          )}
        </Layer>
        {edit && connector && !active && (
          <Layer>
            {endpoints(preview?.id === connector.id ? preview : connector).map(
              (point, index) => (
                <Circle
                  key={connector.id + index}
                  {...point}
                  radius={7}
                  hitStrokeWidth={12}
                  fill={index ? "#5846ee" : "white"}
                  stroke={index ? "white" : "#5846ee"}
                  strokeWidth={2}
                  draggable
                  onDragMove={(e) => {
                    const geometry = moveEndpoint(
                      connector,
                      index,
                      e.target.position(),
                      ref.current!.scaleX(),
                    );
                    setPreview({ ...connector, ...geometry });
                  }}
                  onDragEnd={(e) => {
                    const geometry = moveEndpoint(
                      connector,
                      index,
                      e.target.position(),
                      ref.current!.scaleX(),
                    );
                    e.target.position(
                      endpoints({ ...connector, ...geometry })[index],
                    );
                    setPreview(null);
                    if (geometry !== connector) {
                      const target = targetAt(items, e.target.position());
                      sync.current?.patch(connector.id, {
                        ...geometry,
                        [index ? "to" : "from"]: target,
                      });
                    }
                  }}
                />
              ),
            )}
          </Layer>
        )}
        <Layer listening={false}>
          {Object.entries(peers).map(([key, p]) => (
            <Text
              key={key}
              {...p.cursor}
              text={"➤ " + p.name}
              fill="#7134cf"
              fontSize={16}
            />
          ))}
        </Layer>
      </Stage>
      {active && ref.current && (
        <InlineEditor
          key={active.id}
          stage={ref.current}
          object={active}
          finish={(text) => {
            setEditing(null);
            if (text !== undefined) commitText.current?.(text);
            commitText.current = null;
          }}
        />
      )}
    </>
  );
}
