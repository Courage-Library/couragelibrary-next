"use client";

import { useEffect, useRef, useState } from "react";
import { beginExpoFeedback, submitExpoFeedback } from "@/app/(expo)/expo/actions";
import { EXPO_FEEDBACK_COPY as F } from "@/content/expo/feedback-copy";

/**
 * FEEDBACK-1 form (EXPO-2 scene 10; spec order: rating, who you are, what impressed you, recommend, comment) (shown only when the server says the form is ready: EXPO_FEEDBACK_ENABLED + salts + a real
 * service-role key). Sends ONLY the chosen values, the ?ref kept in memory and the honeypot. No user id, no device id
 * (the server reads its httpOnly cookie). Choices are real radio inputs (keyboard, 44 px+ targets); the result is
 * announced (aria-live).
 */
type Opt = { value: string; label: string };

function Choice({ name, legend, options, value, onChange, optional, wide }: { name: string; legend: string; options: readonly Opt[]; value: string; onChange: (v: string) => void; optional?: boolean; wide?: boolean }) {
  return (
    <fieldset className="xp-fs">
      <legend>
        {legend}
        {optional && <span className="xp-opt"> {F.optional}</span>}
      </legend>
      <div className={wide ? "xp-chips xp-chips--wide" : "xp-chips"}>
        {options.map((o) => (
          <label key={o.value} className={value === o.value ? "xp-chip is-on" : "xp-chip"}>
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              onClick={() => optional && value === o.value && onChange("")}
            />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function FeedbackForm({ active, refCode }: { active: boolean; refCode: string | null }) {
  const [role, setRole] = useState("");
  const [rating, setRating] = useState("");
  const [liked, setLiked] = useState("");
  const [wouldUse, setWouldUse] = useState("");
  const [comment, setComment] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "sending" | "done" | "error"; message?: string }>({ kind: "idle" });
  const pot = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (active && state.kind !== "done") void beginExpoFeedback();
  }, [active, state.kind]);

  if (state.kind === "done") {
    return (
      <div className="xp-card xp-thanks" role="status" data-expo-thanks="">
        <span className="xp-thanks__tick xp-pop" aria-hidden="true">
          ✓
        </span>
        <b className="xp-in xp-d1">{F.thanksH}</b>
        <p className="xp-in xp-d2">{state.message}</p>
      </div>
    );
  }

  const ready = role && rating && wouldUse;
  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || state.kind === "sending") return;
    setState({ kind: "sending" });
    const fd = new FormData();
    fd.set("visitor_role", role);
    fd.set("rating", rating);
    if (liked) fd.set("liked", liked);
    fd.set("would_use", wouldUse);
    if (comment.trim()) fd.set("comment", comment.trim());
    if (refCode) fd.set("ref", refCode);
    fd.set("website", pot.current?.value ?? "");
    try {
      const r = await submitExpoFeedback(fd);
      if (r.ok) setState({ kind: "done", message: r.message });
      else {
        setState({ kind: "error", message: r.message });
        void beginExpoFeedback();
      }
    } catch {
      setState({ kind: "error", message: F.offline });
    }
  };

  return (
    <form className="xp-form" onSubmit={onSubmit} noValidate data-expo-feedback-form="">
      <fieldset className="xp-fs">
        <legend>{F.ratingQ}</legend>
        <div className="xp-stars">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className={Number(rating) >= n ? "xp-star is-on" : "xp-star"}>
              <input type="radio" name="rating" value={n} checked={rating === String(n)} onChange={() => setRating(String(n))} />
              <span aria-hidden="true">★</span>
              <span className="xp-sr">{F.stars(n)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <Choice name="visitor_role" legend={F.roleQ} options={F.roles} value={role} onChange={setRole} />
      <Choice name="liked" legend={F.likedQ} options={F.liked} value={liked} onChange={setLiked} optional wide />
      <Choice name="would_use" legend={F.useQ} options={F.use} value={wouldUse} onChange={setWouldUse} />
      <div className="xp-fs">
        <label htmlFor="xp-comment" className="xp-legend">
          {F.commentQ}
          <span className="xp-opt"> {F.optional}</span>
        </label>
        <textarea id="xp-comment" name="comment" maxLength={500} rows={3} value={comment} onChange={(e) => setComment(e.target.value.slice(0, 500))} />
        <small className="xp-count">{`${comment.length} / 500`}</small>
      </div>
      <div className="xp-pot" aria-hidden="true">
        <label>
          Website
          <input ref={pot} type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>
      <p className="xp-formmsg" aria-live="polite">
        {state.kind === "error" ? state.message : !ready ? F.required : ""}
      </p>
      <button type="submit" className="xp-btn xp-btn--pri" disabled={!ready || state.kind === "sending"} data-expo-send="">
        {state.kind === "sending" ? F.sending : F.send}
      </button>
    </form>
  );
}
