import { useLayoutEffect, useRef } from "react";
import type Konva from "konva";
import type { BoardObject } from "../sync";

type Props = {
  stage: Konva.Stage;
  object: BoardObject;
  finish: (text?: string) => void;
};

export default function InlineEditor({ stage, object, finish }: Props) {
  const input = useRef<HTMLTextAreaElement>(null);
  const original = useRef(object.text);
  const cancelled = useRef(false);
  const { x, y, w, h, type } = object;

  useLayoutEffect(() => {
    const field = input.current!;
    function align() {
      const bounds = stage.container().getBoundingClientRect();
      const point = stage.getAbsoluteTransform().point({ x, y });
      field.style.left = bounds.left + point.x + "px";
      field.style.top = bounds.top + point.y + "px";
      field.style.transform = "scale(" + stage.scaleX() + ")";
    }
    align();
    stage.on("xChange.inline yChange.inline scaleXChange.inline", align);
    window.addEventListener("resize", align);
    return () => {
      stage.off(".inline");
      window.removeEventListener("resize", align);
    };
  }, [stage, x, y]);

  useLayoutEffect(() => {
    const field = input.current!;
    field.focus();
    field.select();
    function outside(e: PointerEvent) {
      if (e.target !== field) field.blur();
    }
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, []);

  return (
    <textarea
      ref={input}
      className="inline-editor"
      aria-label="Edit object text"
      maxLength={20000}
      defaultValue={original.current}
      style={{
        width: Math.max(50, w),
        height: type === "frame" ? 40 : Math.max(40, h),
      }}
      onBlur={(e) => {
        const value = e.currentTarget.value;
        finish(
          cancelled.current || value === original.current ? undefined : value,
        );
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) {
          e.preventDefault();
          e.stopPropagation();
          cancelled.current = e.key === "Escape";
          e.currentTarget.blur();
        }
      }}
    />
  );
}
