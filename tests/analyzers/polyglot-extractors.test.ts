import { beforeAll, describe, expect, it } from "vitest";
import type Parser from "web-tree-sitter";
import { GrammarLoader } from "../../src/analyzers/grammar-loader.js";
import { createDefaultExtractorRegistry } from "../../src/analyzers/language-extractors/registry.js";
import type {
  ExtractionResult,
  LanguageExtractor,
} from "../../src/domain/architecture/graph-types.js";

const loader = new GrammarLoader();

async function extract(
  extractor: LanguageExtractor<Parser.Tree>,
  filePath: string,
  source: string,
): Promise<ExtractionResult> {
  const parser = await loader.createParserForFile(filePath);
  if (parser === undefined) {
    throw new Error(`no grammar for ${filePath}`);
  }
  const tree = parser.parse(source);
  if (tree === null) {
    throw new Error(`no tree for ${filePath}`);
  }
  try {
    return extractor.extract({ source, filePath, tree });
  } finally {
    tree.delete();
    parser.delete();
  }
}

const registry = createDefaultExtractorRegistry();

function extractorFor(filePath: string): LanguageExtractor<Parser.Tree> {
  const extractor = registry.getForFile(filePath);
  if (extractor === undefined) {
    throw new Error(`no extractor for ${filePath}`);
  }
  return extractor;
}

beforeAll(async () => {
  await loader.init();
});

describe("polyglot extractors", () => {
  it("maps every supported extension to an extractor", () => {
    const expected: Record<string, string> = {
      "a.ts": "typescript",
      "a.tsx": "typescript",
      "a.js": "javascript",
      "a.mjs": "javascript",
      "a.go": "go",
      "a.py": "python",
      "a.rs": "rust",
      "a.java": "java",
      "a.cs": "csharp",
    };
    for (const [file, language] of Object.entries(expected)) {
      expect(extractorFor(file).language, file).toBe(language);
    }
    expect(registry.getForFile("a.unknown")).toBeUndefined();
  });

  it("extracts TypeScript/JS symbols and edges (ESM + CommonJS + TS)", async () => {
    const result = await extract(
      extractorFor("src/user.ts"),
      "src/user.ts",
      `import { z } from "zod";
import { helper } from "./helper.js";
const fs = require("node:fs");

export interface User { id: string }
export type UserId = string;
export class UserService {
  find(): User | undefined { return undefined; }
}
export function createUser(id: UserId): User { return { id }; }
function internalHelper() {}
export const buildUser = (id: string) => ({ id });
const notAFunction = 42;
`,
    );
    expect(result.edges.map((edge) => edge.rawTarget)).toEqual([
      "zod",
      "./helper.js",
      "node:fs",
    ]);
    expect(
      result.edges.find((edge) => edge.rawTarget === "./helper.js")
        ?.resolvedTarget,
    ).toBe("src/helper.js");
    const symbols = new Map(
      result.symbols.map((symbol) => [symbol.name, symbol]),
    );
    expect(symbols.get("User")).toMatchObject({
      kind: "interface",
      exported: true,
    });
    expect(symbols.get("UserId")).toMatchObject({
      kind: "type",
      exported: true,
    });
    expect(symbols.get("UserService")).toMatchObject({
      kind: "class",
      exported: true,
    });
    expect(symbols.get("createUser")).toMatchObject({
      kind: "function",
      exported: true,
    });
    expect(symbols.get("internalHelper")?.exported).toBe(false);
    expect(symbols.get("buildUser")).toMatchObject({ kind: "function" });
    expect(symbols.has("notAFunction")).toBe(false);
    expect(symbols.has("find")).toBe(false);
    expect(result.parseWarnings).toEqual([]);
  });

  it("extracts Go imports and exported declarations", async () => {
    const result = await extract(
      extractorFor("internal/ledger/account.go"),
      "internal/ledger/account.go",
      `package ledger

import (
  "context"
  "github.com/acme/ledger/internal/store"
)

type Account struct { ID string }
type Reader interface { Read(ctx context.Context) (Account, error) }

func NewAccount(id string) Account { return Account{ID: id} }
func (a Account) Balance() int { return 0 }
func internal() {}
`,
    );
    expect(result.edges.map((edge) => edge.rawTarget)).toEqual([
      "context",
      "github.com/acme/ledger/internal/store",
    ]);
    const symbols = new Map(
      result.symbols.map((symbol) => [symbol.name, symbol]),
    );
    expect(symbols.get("Account")).toMatchObject({
      kind: "struct",
      exported: true,
    });
    expect(symbols.get("Reader")).toMatchObject({
      kind: "interface",
      exported: true,
    });
    expect(symbols.get("NewAccount")).toMatchObject({
      kind: "function",
      exported: true,
    });
    expect(symbols.get("Balance")?.exported).toBe(true);
    expect(symbols.get("internal")?.exported).toBe(false);
  });

  it("extracts Python imports and top-level defs/classes", async () => {
    const result = await extract(
      extractorFor("app/accounts.py"),
      "app/accounts.py",
      `import os
import requests as http
from .models import Account, Ledger
from typing import Optional

def create_account(name: str) -> Account:
    return Account(name)

class LedgerService:
    def record(self):
        return None

def _private():
    return None
`,
    );
    expect(result.edges.map((edge) => edge.rawTarget)).toEqual([
      "os",
      "requests",
      ".models",
      "typing",
    ]);
    const symbols = new Map(
      result.symbols.map((symbol) => [symbol.name, symbol]),
    );
    expect(symbols.get("create_account")).toMatchObject({
      kind: "function",
      exported: true,
    });
    expect(symbols.get("LedgerService")).toMatchObject({
      kind: "class",
      exported: true,
    });
    expect(symbols.get("_private")?.exported).toBe(false);
    expect(symbols.has("record")).toBe(false);
  });

  it("extracts Rust use/mod and pub items", async () => {
    const result = await extract(
      extractorFor("src/wallet.rs"),
      "src/wallet.rs",
      `use std::collections::HashMap;
use crate::store::{Ledger, Account};

pub struct Wallet { balance: u64 }
pub trait LedgerLike { fn record(&self); }
pub enum Status { Open, Closed }
pub fn open_wallet() -> Wallet { Wallet { balance: 0 } }
fn private_helper() {}
mod internal;
`,
    );
    expect(result.edges.map((edge) => edge.rawTarget)).toEqual([
      "std::collections::HashMap",
      "crate::store::Ledger",
      "crate::store::Account",
    ]);
    const symbols = new Map(
      result.symbols.map((symbol) => [symbol.name, symbol]),
    );
    expect(symbols.get("Wallet")).toMatchObject({
      kind: "struct",
      exported: true,
    });
    expect(symbols.get("LedgerLike")).toMatchObject({
      kind: "interface",
      exported: true,
    });
    expect(symbols.get("Status")).toMatchObject({ kind: "type" });
    expect(symbols.get("open_wallet")?.exported).toBe(true);
    expect(symbols.get("private_helper")?.exported).toBe(false);
    expect(symbols.get("internal")).toMatchObject({
      kind: "type",
      exported: false,
    });
  });

  it("extracts Java imports, types and methods", async () => {
    const result = await extract(
      extractorFor("src/main/java/com/acme/LedgerService.java"),
      "src/main/java/com/acme/LedgerService.java",
      `package com.acme.ledger;

import com.acme.shared.Money;
import java.util.List;

public class LedgerService {
  public void record(Money amount) {}
  private void internal() {}
}

interface LedgerView {}

record Ledger(int id) {}
`,
    );
    expect(result.edges.map((edge) => edge.rawTarget)).toEqual([
      "com.acme.shared.Money",
      "java.util.List",
    ]);
    const symbols = new Map(
      result.symbols.map((symbol) => [symbol.name, symbol]),
    );
    expect(symbols.get("LedgerService")).toMatchObject({
      kind: "class",
      exported: true,
    });
    expect(symbols.get("record")?.exported).toBe(true);
    expect(symbols.get("internal")?.exported).toBe(false);
    expect(symbols.get("LedgerView")).toMatchObject({
      kind: "interface",
      exported: false,
    });
    expect(symbols.get("Ledger")?.kind).toBe("class");
  });

  it("extracts C# using directives and public types", async () => {
    const result = await extract(
      extractorFor("src/LedgerService.cs"),
      "src/LedgerService.cs",
      `using System;
using Acme.Shared;

namespace Acme.Ledger;

public class LedgerService {
  public void Record() {}
  private void Internal() {}
}

public interface ILedger {}
public record Entry(int Id);
`,
    );
    expect(result.edges.map((edge) => edge.rawTarget)).toEqual([
      "System",
      "Acme.Shared",
    ]);
    const symbols = new Map(
      result.symbols.map((symbol) => [symbol.name, symbol]),
    );
    expect(symbols.get("LedgerService")).toMatchObject({
      kind: "class",
      exported: true,
    });
    expect(symbols.get("Record")?.exported).toBe(true);
    expect(symbols.get("Internal")?.exported).toBe(false);
    expect(symbols.get("ILedger")).toMatchObject({
      kind: "interface",
      exported: true,
    });
    expect(symbols.get("Entry")?.kind).toBe("class");
  });

  it("recovers from malformed syntax with warnings instead of throwing", async () => {
    const malformed: Array<[string, string]> = [
      ["broken.ts", "export function broken( { const x = ;"],
      ["broken.go", "package main\nfunc broken( {"],
      ["broken.py", "def broken(:\n    pass\n"],
      ["broken.rs", "pub fn broken( {"],
      ["Broken.java", "public class Broken { void x( {"],
      ["Broken.cs", "public class Broken { void X( {"],
    ];
    for (const [file, source] of malformed) {
      const result = await extract(extractorFor(file), file, source);
      expect(result.parseWarnings.length, file).toBeGreaterThan(0);
    }
  });
});
