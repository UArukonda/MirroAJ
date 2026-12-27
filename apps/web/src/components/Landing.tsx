import { useState } from "react";
import {
  Layers,
  ArrowRight,
  MousePointer2,
  Lightbulb,
  MessagesSquare,
  Map,
  Check,
  Heart,
  Star,
} from "lucide-react";
import "./landing.css";

const examples = [
  {
    title: "Brainstorm",
    icon: Lightbulb,
    board: "Launch ideas",
    notes: ["Host a live demo", "Invite beta testers", "Share a sneak peek"],
  },
  {
    title: "Retrospective",
    icon: MessagesSquare,
    board: "Sprint retro",
    notes: ["Keep pairing", "Shorten standups", "Start a demo day"],
  },
  {
    title: "User journey",
    icon: Map,
    board: "First day in Mirro",
    notes: ["Create a board", "Invite a teammate", "Share an idea"],
  },
];

export default function Landing() {
  const [index, choose] = useState(0);
  const example = examples[index];
  return (
    <main className="landing">
      <header>
        <strong>
          <Layers />
          Mirro
        </strong>
        <a href="?auth=login">Sign in</a>
        <a className="join" href="?auth=signup">
          Get started <ArrowRight />
        </a>
      </header>
      <div className="hero">
        <div className="intro">
          <h1>
            Think out loud.
            <br />
            <em>Together.</em>
          </h1>
          <p>
            Sketch a flow, run a retro, or turn a handful of sticky notes into a
            plan. Give your team one whiteboard to work on, even offline.
          </p>
          <a className="join" href="?auth=signup">
            Create your first board <ArrowRight />
          </a>
        </div>
        <div className="samples">
          <div className="demo" aria-live="polite">
            <b>
              <Layers />
              {example.board}
            </b>
            <svg className="paths" viewBox="0 0 600 460" aria-hidden="true">
              <path
                d="M214 146 Q277 88 357 142 l-11 -21 M357 142 l-25 2 M454 234 Q452 353 369 357 l19 -14 M369 357 l20 10"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                fill="none"
              />
            </svg>
            {example.notes.map((text, i) => {
              const Icon = [Star, Heart, Check][i];
              return (
                <div key={i} className={"memo m" + i}>
                  <Icon />
                  {text}
                </div>
              );
            })}
            <span className="pointer">
              <MousePointer2 />
              Maya
            </span>
            <span className="pointer second">
              <MousePointer2 />
              Leo
            </span>
          </div>
          <div className="switcher" role="group" aria-label="Board examples">
            {examples.map(({ title, icon: Icon }, i) => (
              <button
                key={title}
                aria-pressed={index === i}
                onClick={() => choose(i)}
              >
                <Icon />
                {title}
              </button>
            ))}
          </div>
        </div>
      </div>
      <footer>
        Mirro <span>Collaborative whiteboard</span>
        <a href="?auth=login">
          Open your workspace <ArrowRight />
        </a>
      </footer>
    </main>
  );
}
