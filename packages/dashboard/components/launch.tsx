"use client";
import { useQueryClient } from "@tanstack/react-query";
import { refreshHistory } from "./runs/use-activity-page";
import { useChatRead } from "./chat/chat-queries";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import type { Definition, FieldSchema, Json } from "@melon/agent-contract";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "./ui/dialog";
import { Button } from "./ui/button";
import { parseField, stringItems } from "../lib/launch-input";
import { api } from "../lib/api";
function fields(schema: FieldSchema) {
  return Object.entries(
    (schema.properties ?? {}) as Record<string, FieldSchema>,
  );
}
function inputOptions(def?: Definition): FieldSchema[] {
  const schema = def?.inputSchema ?? {};
  const alternatives = schema.anyOf ?? schema.oneOf;
  return Array.isArray(alternatives) ? alternatives : [schema];
}
export function Launch({
  defs,
  initial,
  previous,
  onLaunched,
}: {
  defs: Definition[];
  initial?: string;
  previous?: Json;
  onLaunched?: () => void;
}) {
  const router = useRouter();
  const client = useQueryClient();
  const [open, setOpen] = useState(false),
    [id, setId] = useState(""),
    [option, setOption] = useState(0),
    [values, setValues] = useState<Record<string, string>>({}),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [key, setKey] = useState("");
  const target = defs.find((d) => d.id === id) ?? defs[0];
  const schema = useChatRead<Definition[]>(["definition", target?.id], "catalog?agent=" + encodeURIComponent(target?.id ?? ""), {
    enabled: open && !!target,
  });
  const def = schema.data?.find(entry => entry.id === target?.id);
  useEffect(() => {
    if (def && open) loadInput(def, previous);
  }, [open, def?.id, previous]);
  const options = inputOptions(def);
  const activeSchema = options[option] ?? options[0];
  const activeFields = fields(activeSchema);
  const required = new Set(Array.isArray(activeSchema?.required) ? activeSchema.required : []);
  function change(next: Record<string, string>) {
    setValues(next);
    setKey(crypto.randomUUID());
    setError("");
  }
  function loadInput(definition?: Definition, input?: Json) {
    const data = input && typeof input === "object" && !Array.isArray(input) ? input : {};
    const choices = inputOptions(definition);
    const selected = choices.findIndex((choice) =>
      fields(choice).some(([name]) => Object.hasOwn(data, name)),
    );
    const index = Math.max(0, selected);
    setOption(index);
    const next: Record<string, string> = {};
    for (const [name, schema] of fields(choices[index])) {
      const value = data[name];
      if (value === undefined) {
        if (Array.isArray(schema.enum) && (choices[index].required as string[] | undefined)?.includes(name)) next[name] = String(schema.enum[0]);
        continue;
      }
      if (stringItems(schema) && Array.isArray(value)) {
        next[name] = value.join("\n");
      } else {
        next[name] = typeof value === "string" ? value : JSON.stringify(value, null, 2);
      }
    }
    change(next);
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!def) return;
    setBusy(true);
    setError("");
    try {
      const input: Record<string, Json> = {};
      for (const [name, schema] of activeFields) {
        const parsed = parseField(name, schema, values[name], required.has(name));
        if (parsed !== undefined) input[name] = parsed;
      }
      const res = await api<{ id: string }>("runs", {
        method: "POST",
        body: JSON.stringify({ id: key, agent: def.id, input }),
      });
      setOpen(false);
      onLaunched?.();
      refreshHistory(client, def.id);
      router.push("/runs/" + encodeURIComponent(res.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Launch failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (v) {
          const selected = defs.find((entry) => entry.id === initial) ?? defs[0];
          setId(selected?.id ?? "");
          setError("");
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant={previous ? "secondary" : "primary"} disabled={!defs.length}>
          <Plus size={15} />
          {previous ? "Start over" : "Start run"}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{defs.length > 1 ? "Start a run" : "Start " + target?.name}</DialogTitle>
        <DialogDescription>{target?.description}</DialogDescription>
        {!def && <p role="status">{schema.error ? "Inputs unavailable. Reopen to try again." : "Loading inputs…"}</p>}
        <form onSubmit={submit}>
          {defs.length > 1 && <label>
            Agent or workflow
            <select
              value={target?.id ?? ""}
              onChange={(e) => {
                setId(e.target.value);
                setError("");
              }}
            >
              {(["agent", "workflow"] as const).map((kind) => {
                const group = defs.filter((d) => (d.kind ?? "agent") === kind);
                return (
                  group.length > 0 && (
                    <optgroup
                      key={kind}
                      label={kind === "workflow" ? "Workflows" : "Agents"}
                    >
                      {group.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </optgroup>
                  )
                );
              })}
            </select>
          </label>}
          {def && (
            <>
              <div className="row">
                <h3>Inputs</h3>
                <Button type="button" onClick={() => loadInput(def, def.example)}>
                  Load example
                </Button>
              </div>
              {options.length > 1 && (
                <div className="source-options" role="group" aria-label="Input source">
                  {options.map((choice, index) => {
                    const [fieldName, field] = fields(choice)[0] ?? [];
                    return (
                      <Button
                        key={index}
                        type="button"
                        aria-pressed={option === index}
                        onClick={() => {
                          setOption(index);
                          change(values);
                        }}
                      >
                        {String(choice.title ?? field?.description ?? fieldName ?? "Option " + (index + 1))}
                      </Button>
                    );
                  })}
                </div>
              )}
              <div className="launch-fields">
              {activeFields.filter(([,schema])=>!schema.hidden).map(([name, schema]) => (
                <div className="input-field" key={name} data-wide={schema.type!=="string"||Number(schema.maxLength)>150}>
                  <label>
                    <span>{String(schema.title ?? schema.description ?? name)}{!required.has(name) && <small className="optional">Optional</small>}</span>
                    {Array.isArray(schema.enum) || schema.type === "boolean" ? (
                      <select required={required.has(name)} value={values[name] ?? ""} onChange={e=>change({...values,[name]:e.target.value})}>
                        <option disabled={required.has(name)} value="">Choose…</option>
                        {(Array.isArray(schema.enum) ? schema.enum : [true, false]).map(item=><option key={String(item)} value={String(item)}>{String(item)}</option>)}
                      </select>
                    ) : stringItems(schema) ? (
                      <textarea
                        rows={3}
                        required={required.has(name) && Number(schema.minItems) > 0}
                        autoCapitalize="none"
                        spellCheck={false}
                        placeholder={Array.isArray(schema.examples) ? String(schema.examples[0]) : undefined}
                        aria-describedby={name + "-instructions"}
                        value={values[name] ?? ""}
                        onChange={(e) => change({ ...values, [name]: e.target.value })}
                      />
                    ) : schema.type === "number" || schema.type === "integer" ? (
                      <input type="number" step={schema.type === "integer" ? 1 : "any"}
                        min={typeof schema.minimum === "number" ? schema.minimum : undefined}
                        max={typeof schema.maximum === "number" ? schema.maximum : undefined}
                        required={required.has(name)} value={values[name] ?? ""}
                        onChange={e => change({ ...values, [name]: e.target.value })} />
                    ) : schema.type==="string" && Number(schema.maxLength)>500 ? (
                      <textarea rows={6} placeholder={Array.isArray(schema.examples)?String(schema.examples[0]):undefined} required={required.has(name)} maxLength={Number(schema.maxLength)}
                        value={values[name] ?? ""} onChange={e=>change({...values,[name]:e.target.value})} />
                    ) : schema.type === "string" ? (
                      <input required={required.has(name)}
                        placeholder={typeof schema.examples==="object" && Array.isArray(schema.examples) ? String(schema.examples[0]) : ""}
                        maxLength={typeof schema.maxLength==="number"?schema.maxLength:undefined}
                        value={values[name] ?? ""}
                        onChange={(e) =>
                          change({ ...values, [name]: e.target.value })
                        }
                      />
                    ) : (
                      <textarea
                        rows={6}
                        aria-label={String(schema.title ?? schema.description ?? name)}
                        value={values[name] ?? ""}
                        onChange={(e) =>
                          change({ ...values, [name]: e.target.value })
                        }
                      />
                    )}
                  </label>
                  {stringItems(schema) && (
                    <small id={name + "-instructions"}>{stringItems(schema)?.format === "hostname" ? "Separate entries with commas or new lines." : "One entry per line."}</small>
                  )}
                </div>
              ))}
              </div>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <footer>
            <Button variant="primary" disabled={busy || !def}>
              {busy ? "Starting…" : "Start run"}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
