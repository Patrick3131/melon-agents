"use client";
import { useState } from "react";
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
function isDomainList(schema: FieldSchema) {
  const items = schema.items;
  return schema.type === "array" && !!items && typeof items === "object" &&
    "format" in items && items.format === "hostname";
}
export function Launch({
  defs,
  initial,
  previous,
}: {
  defs: Definition[];
  initial?: string;
  previous?: Json;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false),
    [id, setId] = useState(""),
    [option, setOption] = useState(0),
    [values, setValues] = useState<Record<string, string>>({}),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [key, setKey] = useState("");
  const def = defs.find((d) => d.id === id) ?? defs[0];
  const options = inputOptions(def);
  const activeFields = fields(options[option] ?? options[0]);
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
      if (value === undefined) continue;
      if (isDomainList(schema) && Array.isArray(value)) {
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
        if (isDomainList(schema)) {
          const domains = (values[name] ?? "").split(/[\s,]+/).filter(Boolean);
          if (!domains.length) throw new Error("Enter at least one domain.");
          input[name] = domains;
          continue;
        }
        if (values[name] === undefined || values[name] === "") continue;
        try {
          input[name] =
            schema.type === "string" ? values[name] : JSON.parse(values[name]);
        } catch {
          throw new Error(
            "Enter valid JSON for " + (schema.description ?? name) + ".",
          );
        }
      }
      const res = await api<{ id: string }>("runs", {
        method: "POST",
        body: JSON.stringify({ id: key, agent: def.id, input }),
      });
      setOpen(false);
      router.push("/runs/" + res.id);
      router.refresh();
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
          loadInput(selected, previous);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant={previous ? "secondary" : "primary"} disabled={!defs.length}>
          <Plus size={15} />
          {previous ? "Start over" : "New run"}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Start a run</DialogTitle>
        <DialogDescription>{def?.description}</DialogDescription>
        <form onSubmit={submit}>
          <label>
            Agent or workflow
            <select
              value={def?.id ?? ""}
              onChange={(e) => {
                setId(e.target.value);
                loadInput(defs.find((entry) => entry.id === e.target.value));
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
          </label>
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
              {activeFields.map(([name, schema]) => (
                <div className="input-field" key={name}>
                  <label>
                    {String(schema.description ?? name)}
                    {isDomainList(schema) ? (
                      <textarea
                        rows={3}
                        required
                        autoCapitalize="none"
                        spellCheck={false}
                        placeholder={"acme.com\nexample.org"}
                        aria-describedby={name + "-instructions"}
                        value={values[name] ?? ""}
                        onChange={(e) => change({ ...values, [name]: e.target.value })}
                      />
                    ) : schema.type === "string" ? (
                      <input
                        value={values[name] ?? ""}
                        onChange={(e) =>
                          change({ ...values, [name]: e.target.value })
                        }
                      />
                    ) : (
                      <textarea
                        rows={6}
                        aria-label={String(schema.description ?? name)}
                        value={values[name] ?? ""}
                        onChange={(e) =>
                          change({ ...values, [name]: e.target.value })
                        }
                      />
                    )}
                  </label>
                  {isDomainList(schema) && (
                    <small id={name + "-instructions"}>Separate domains with commas or new lines.</small>
                  )}
                </div>
              ))}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <footer>
            <Button variant="primary" disabled={busy}>
              {busy ? "Starting…" : "Start run"}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
