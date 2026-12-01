"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useOrg, useOrgHref } from "@/components/org-provider";
import type { Proposal } from "@/lib/chat-agent/catalog";
import { cn } from "@/lib/utils";

type Message = { role: "user" | "assistant"; content: string };

const NOTICE =
  "Don't enter names, email addresses or phone numbers. Use your child's grade and skill level instead.";
const FALLBACK_ERROR =
  "The assistant is unavailable right now. You can register manually below.";

/** The server accepts at most 12 messages, starting with the parent's. */
function recentHistory(messages: Message[]): Message[] {
  const recent = messages.slice(-11);
  return recent[0]?.role === "assistant" ? recent.slice(1) : recent;
}

export function RegistrationAssistant() {
  const org = useOrg();
  const orgHref = useOrgHref();
  const [enabled, setEnabled] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/orgs/${org.id}/assistant`)
      .then((res) => (res.ok ? res.json() : { enabled: false }))
      .then((body) => !cancelled && setEnabled(Boolean(body.enabled)))
      .catch(() => !cancelled && setEnabled(false));
    return () => {
      cancelled = true;
    };
  }, [org.id]);

  if (!enabled) return null;

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const text = input.trim();
    if (!text || loading) return;
    const next: Message[] = [...messages, { role: "user", content: text }];
    setMessages(next);
    setInput("");
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/orgs/${org.id}/assistant`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages: recentHistory(next) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof body.error === "string" ? body.error : FALLBACK_ERROR);
        return;
      }
      setMessages([...next, { role: "assistant", content: String(body.reply ?? "") }]);
      if (body.proposal) setProposal(body.proposal as Proposal);
    } catch {
      setError(FALLBACK_ERROR);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card data-testid="registration-assistant" className="bg-background pt-0 shadow-sm">
      <CardHeader className="border-t-4 border-b border-t-brand border-b-brand-border bg-brand-soft pt-4">
        <CardTitle className="font-heading text-xl">Registration helper</CardTitle>
        <p className="text-sm text-muted-foreground">
          Tell me about your child and I&apos;ll suggest a program, weeks and gear. You
          confirm everything at checkout.
        </p>
      </CardHeader>
      <CardContent className="space-y-4 pt-4">
        <p className="text-sm text-muted-foreground">{NOTICE}</p>

        <ul className="space-y-2" aria-live="polite">
          {messages.map((message, index) => (
            <li
              key={index}
              className={cn(
                "rounded-lg px-3 py-2 text-sm",
                message.role === "user" ? "bg-muted" : "border border-border",
              )}
            >
              {message.content}
            </li>
          ))}
        </ul>

        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}

        {proposal ? (
          <div className="space-y-2 rounded-lg border border-brand-border bg-brand-soft p-3 text-sm">
            <p className="font-medium">{proposal.programName}</p>
            <ul className="space-y-2">
              {proposal.clinics.map((clinic, index) => {
                const base = orgHref(`/register/${proposal.childId}/${clinic.clinicId}`);
                const cart =
                  index === 0 && proposal.addons.length > 0
                    ? `?cart=${encodeURIComponent(JSON.stringify(proposal.addons))}`
                    : "";
                return (
                  <li key={clinic.clinicId} className="flex items-center justify-between gap-2">
                    <span>
                      {clinic.label} · ${clinic.priceUsd}
                    </span>
                    <Link
                      href={`${base}${cart}`}
                      className={buttonVariants({ size: "sm" })}
                    >
                      Register {clinic.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
            {proposal.addons.length > 0 ? (
              <p>
                Gear:{" "}
                {proposal.addons.map((a) => `${a.quantity} × ${a.skuId} (${a.size})`).join(", ")}
              </p>
            ) : null}
            <p className="font-medium">Estimated total: ${proposal.totalUsd}</p>
          </div>
        ) : null}

        <form onSubmit={send} className="flex gap-2">
          <Input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="e.g. My 4th grader is a beginner and free in July"
            maxLength={500}
            aria-label="Message to the registration helper"
          />
          <Button type="submit" disabled={loading || !input.trim()}>
            {loading ? "Thinking…" : "Send"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
