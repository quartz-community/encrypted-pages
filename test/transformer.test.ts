import { describe, expect, it, vi } from "vitest";
import { EncryptedPages, PASSWORD_KEY, decrypt, inheritedPasswords } from "../src/transformer";
import { createCtx } from "./helpers";
import type { Root as HastRoot, Element } from "hast";
import { VFile } from "vfile";

function createHastTree(text: string): HastRoot {
  return {
    type: "root",
    children: [
      {
        type: "element",
        tagName: "article",
        properties: {},
        children: [
          {
            type: "element",
            tagName: "p",
            properties: {},
            children: [{ type: "text", value: text }],
          },
        ],
      },
    ],
  };
}

async function runTransformer(
  tree: HastRoot,
  vfile: VFile,
  options: Parameters<typeof EncryptedPages>[0] = {},
) {
  const ctx = createCtx();
  const transformer = EncryptedPages(options);
  const plugins = transformer.htmlPlugins?.(ctx) ?? [];

  for (const pluginEntry of plugins) {
    const pluginFn = Array.isArray(pluginEntry) ? pluginEntry[0] : pluginEntry;
    const attacher = pluginFn as () => (tree: HastRoot, file: VFile) => void;
    const transform = attacher();
    await transform(tree, vfile);
  }

  return { tree, vfile };
}

describe("EncryptedPages transformer", () => {
  it("skips pages without a password in frontmatter", async () => {
    const tree = createHastTree("Hello world");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Public Page" } };

    await runTransformer(tree, vfile);

    const article = tree.children[0] as Element;
    expect(article.tagName).toBe("article");
    expect((vfile.data as Record<string, unknown>).encrypted).toBeUndefined();
    expect((vfile.data as Record<string, unknown>).unlisted).toBeUndefined();
  });

  it("encrypts pages with a password in frontmatter", async () => {
    const tree = createHastTree("Secret content");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Secret Page", password: "test123" } };

    await runTransformer(tree, vfile);

    const container = tree.children[0] as Element;
    expect(container.tagName).toBe("div");
    expect((container.properties?.className as string[]) ?? []).toContain("encrypted-page");

    expect(typeof container.properties?.["data-encrypted"]).toBe("string");
    expect(container.properties?.["data-iterations"]).toBe("600000");

    expect((vfile.data as Record<string, unknown>).encrypted).toBe(true);
    expect((vfile.data as Record<string, unknown>).text).toBe("");
    expect((vfile.data as Record<string, unknown>).description).toBe("");
  });

  it("can decrypt what it encrypted (roundtrip)", async () => {
    const tree = createHastTree("Roundtrip test content");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Test", password: "mypassword" } };

    await runTransformer(tree, vfile);

    const container = tree.children[0] as Element;
    const encryptedData = container.properties?.["data-encrypted"] as string;
    expect(encryptedData).toBeTruthy();

    const decrypted = decrypt(encryptedData, "mypassword", 600_000);
    expect(decrypted).toContain("Roundtrip test content");
  });

  it("fails to decrypt with wrong password", async () => {
    const tree = createHastTree("Protected content");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Test", password: "correct" } };

    await runTransformer(tree, vfile);

    const container = tree.children[0] as Element;
    const encryptedData = container.properties?.["data-encrypted"] as string;

    expect(() => decrypt(encryptedData, "wrong", 600_000)).toThrow();
  });

  it("respects custom password field name", async () => {
    const tree = createHastTree("Custom field content");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Test", secret: "pw123" } };

    await runTransformer(tree, vfile, { passwordField: "secret" });

    const container = tree.children[0] as Element;
    expect((container.properties?.className as string[]) ?? []).toContain("encrypted-page");
    expect((vfile.data as Record<string, unknown>).encrypted).toBe(true);
  });

  it("respects custom iteration count", async () => {
    const tree = createHastTree("Custom iterations");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Test", password: "pw" } };

    await runTransformer(tree, vfile, { iterations: 1000 });

    const container = tree.children[0] as Element;
    expect(container.properties?.["data-iterations"]).toBe("1000");

    const encryptedData = container.properties?.["data-encrypted"] as string;
    const decrypted = decrypt(encryptedData, "pw", 1000);
    expect(decrypted).toContain("Custom iterations");
  });

  it("ignores empty password string", async () => {
    const tree = createHastTree("Not encrypted");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Test", password: "" } };

    await runTransformer(tree, vfile);

    const article = tree.children[0] as Element;
    expect(article.tagName).toBe("article");
    expect((vfile.data as Record<string, unknown>).encrypted).toBeUndefined();
  });

  it("encrypts with a numeric password's string form (`password: 12345`)", async () => {
    const tree = createHastTree("PIN content");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Test", password: 12345 } };

    await runTransformer(tree, vfile, { iterations: 1000 });

    expect((vfile.data as Record<string, unknown>).encrypted).toBe(true);
    const container = tree.children[0] as Element;
    expect(decrypt(container.properties["data-encrypted"] as string, "12345", 1000)).toContain(
      "PIN content",
    );
  });

  it("warns when YAML reads a password as a number that differs from what was written", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const tree = createHastTree("PIN content");
      const vfile = new VFile({
        path: "pin.md",
        value: "---\ntitle: Test\npassword: 0042 # the PIN\n---\nPIN content",
      });
      vfile.data = { frontmatter: { title: "Test", password: 42 } } as VFile["data"];
      (vfile.data as Record<string, unknown>).relativePath = "pin.md";
      await runTransformer(tree, vfile, { iterations: 1000 });
      const container = tree.children[0] as Element;
      expect(decrypt(container.properties["data-encrypted"] as string, "42", 1000)).toContain(
        "PIN content",
      );
      expect(warn).toHaveBeenCalledOnce();
      expect(warn.mock.calls[0]![0]).toMatch(/pin\.md.*0042.*"42".*Quote/);

      warn.mockClear();
      const plain = new VFile({ value: "---\npassword: 1234\n---\n" });
      plain.data = { frontmatter: { title: "T", password: 1234 } };
      await runTransformer(createHastTree("x"), plain, { iterations: 1000 });
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it.each([
    ["a list", ["a", "b"], "a,b"],
    ["an object", { a: 1 }, "[object Object]"],
    ["true", true, "true"],
    ["false", false, "false"],
  ])(
    "never publishes a page whose password is %s in the clear: locked with a random key, and a warning",
    async (_kind, password, stringForm) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const tree = createHastTree("Secret content");
        const vfile = new VFile("");
        vfile.data = { frontmatter: { title: "Test", password } };
        (vfile.data as Record<string, unknown>).relativePath = "odd.md";

        await runTransformer(tree, vfile, { iterations: 1000 });

        expect((vfile.data as Record<string, unknown>).encrypted).toBe(true);
        const container = tree.children[0] as Element;
        expect(JSON.stringify(tree)).not.toContain("Secret content");
        expect(() =>
          decrypt(container.properties["data-encrypted"] as string, stringForm, 1000),
        ).toThrow();
        expect(warn).toHaveBeenCalledOnce();
        expect(warn.mock.calls[0]![0]).toMatch(/odd\.md.*"password".*locked/);
      } finally {
        warn.mockRestore();
      }
    },
  );

  it.each([null, ""])("leaves a page with an empty password (%j) unencrypted", async (password) => {
    const tree = createHastTree("Public");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Test", password } };

    await runTransformer(tree, vfile);

    expect((tree.children[0] as Element).tagName).toBe("article");
    expect((vfile.data as Record<string, unknown>).encrypted).toBeUndefined();
  });

  it("does not mark encrypted pages as unlisted by default", async () => {
    const tree = createHastTree("Hidden content");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Test", password: "pw" } };

    await runTransformer(tree, vfile);

    expect((vfile.data as Record<string, unknown>).encrypted).toBe(true);
    expect((vfile.data as Record<string, unknown>).unlisted).toBeUndefined();
  });

  it("marks encrypted pages as unlisted when unlistWhenEncrypted is true", async () => {
    const tree = createHastTree("Hidden content");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Test", password: "pw" } };

    await runTransformer(tree, vfile, { unlistWhenEncrypted: true });

    expect((vfile.data as Record<string, unknown>).encrypted).toBe(true);
    expect((vfile.data as Record<string, unknown>).unlisted).toBe(true);
  });

  it("does not mark non-encrypted pages as unlisted even when unlistWhenEncrypted is true", async () => {
    const tree = createHastTree("Public content");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Public Page" } };

    await runTransformer(tree, vfile, { unlistWhenEncrypted: true });

    expect((vfile.data as Record<string, unknown>).encrypted).toBeUndefined();
    expect((vfile.data as Record<string, unknown>).unlisted).toBeUndefined();
  });

  it("respects frontmatter unlisted: true override without unlistWhenEncrypted", async () => {
    const tree = createHastTree("Secret");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Test", password: "pw", unlisted: true } };

    await runTransformer(tree, vfile);

    expect((vfile.data as Record<string, unknown>).unlisted).toBe(true);
  });

  it("respects frontmatter unlisted: false override when unlistWhenEncrypted is true", async () => {
    const tree = createHastTree("Secret");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Test", password: "pw", unlisted: false } };

    await runTransformer(tree, vfile, { unlistWhenEncrypted: true });

    expect((vfile.data as Record<string, unknown>).encrypted).toBe(true);
    expect((vfile.data as Record<string, unknown>).unlisted).toBe(false);
  });

  it("marks encrypted pages as stealth when frontmatter.stealth is true", async () => {
    const tree = createHastTree("Stealth content");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Test", password: "pw", stealth: true } };

    await runTransformer(tree, vfile);

    expect((vfile.data as Record<string, unknown>).encrypted).toBe(true);
    expect((vfile.data as Record<string, unknown>).stealth).toBe(true);
  });

  it("stealth implies unlisted, even when frontmatter.unlisted is absent", async () => {
    const tree = createHastTree("Stealth content");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Test", password: "pw", stealth: true } };

    await runTransformer(tree, vfile);

    expect((vfile.data as Record<string, unknown>).unlisted).toBe(true);
  });

  it("stealth overrides explicit frontmatter.unlisted: false", async () => {
    const tree = createHastTree("Stealth content");
    const vfile = new VFile("");
    vfile.data = {
      frontmatter: { title: "Test", password: "pw", stealth: true, unlisted: false },
    };

    await runTransformer(tree, vfile);

    expect((vfile.data as Record<string, unknown>).stealth).toBe(true);
    expect((vfile.data as Record<string, unknown>).unlisted).toBe(true);
  });

  it("does not mark non-encrypted pages as stealth even when frontmatter.stealth is true", async () => {
    const tree = createHastTree("Public content");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Public Page", stealth: true } };

    await runTransformer(tree, vfile);

    expect((vfile.data as Record<string, unknown>).encrypted).toBeUndefined();
    expect((vfile.data as Record<string, unknown>).stealth).toBeUndefined();
    expect((vfile.data as Record<string, unknown>).unlisted).toBeUndefined();
  });

  it("ignores non-boolean stealth values (string)", async () => {
    const tree = createHastTree("Secret");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Test", password: "pw", stealth: "true" } };

    await runTransformer(tree, vfile);

    expect((vfile.data as Record<string, unknown>).encrypted).toBe(true);
    expect((vfile.data as Record<string, unknown>).stealth).toBeUndefined();
  });

  it("does not mark encrypted pages as stealth when stealth is false", async () => {
    const tree = createHastTree("Secret");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Test", password: "pw", stealth: false, unlisted: true } };

    await runTransformer(tree, vfile);

    expect((vfile.data as Record<string, unknown>).stealth).toBeUndefined();
    expect((vfile.data as Record<string, unknown>).unlisted).toBe(true);
  });
});

describe("the password is not left where a component shows it", () => {
  it("takes it out of the frontmatter and note-properties' copy, and keeps it apart", async () => {
    const tree = createHastTree("Secret content");
    const vfile = new VFile("");
    vfile.data = {
      frontmatter: { title: "Secret", password: "hunter2", tags: ["private"] },
      // note-properties (order 5) copies the frontmatter it shows; with includeAll: true, all of it
      noteProperties: { properties: { password: "hunter2", tags: ["private"] }, hideView: false },
    };

    await runTransformer(tree, vfile, { iterations: 1000 });

    const data = vfile.data as Record<string, unknown>;
    expect(data.frontmatter).toEqual({ title: "Secret", tags: ["private"] });
    expect(data.noteProperties).toEqual({ properties: { tags: ["private"] }, hideView: false });
    expect(data[PASSWORD_KEY]).toBe("hunter2");
    expect(JSON.stringify([data.frontmatter, data.noteProperties])).not.toContain("hunter2");
    // and the page is still encrypted with it
    const container = tree.children[0] as Element;
    expect(decrypt(container.properties?.["data-encrypted"] as string, "hunter2", 1000)).toContain(
      "Secret content",
    );
  });

  it("takes out a custom password field", async () => {
    const tree = createHastTree("x");
    const vfile = new VFile("");
    vfile.data = {
      frontmatter: { title: "T", secret: "s3cret", password: "not the field" },
      noteProperties: { properties: { secret: "s3cret" } },
    };
    await runTransformer(tree, vfile, { passwordField: "secret", iterations: 1000 });
    const data = vfile.data as Record<string, unknown>;
    expect(data.frontmatter).toEqual({ title: "T", password: "not the field" });
    expect(data.noteProperties).toEqual({ properties: {} });
    expect(data[PASSWORD_KEY]).toBe("s3cret");
  });

  it("takes out a value that isn't a password too (the page stays locked)", async () => {
    const tree = createHastTree("x");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "T", password: ["a", "b"] } };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await runTransformer(tree, vfile, { iterations: 1000 });
    warn.mockRestore();
    expect((vfile.data as Record<string, unknown>).frontmatter).toEqual({ title: "T" });
    expect((vfile.data as Record<string, unknown>).encrypted).toBe(true);
  });

  it("leaves pages without a password as they are", async () => {
    const tree = createHastTree("x");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "T" }, noteProperties: { properties: { title: "T" } } };
    await runTransformer(tree, vfile);
    const data = vfile.data as Record<string, unknown>;
    expect(data.frontmatter).toEqual({ title: "T" });
    expect(data[PASSWORD_KEY]).toBeUndefined();
  });
});

describe("EncryptedPages on pages rendered from files (quartz-community/bases-page#11)", () => {
  const note = (slug: string, frontmatter: Record<string, unknown>) => {
    const vfile = new VFile("");
    vfile.data = {
      slug,
      relativePath: `${slug}.md`,
      frontmatter: { title: slug, ...frontmatter },
    } as Record<string, unknown>;
    return [{ type: "root", children: [] }, vfile] as [HastRoot, VFile];
  };
  const content = [note("locked", { password: "hunter2" }), note("public", {})];

  async function runVirtual(data: Record<string, unknown>, options = {}) {
    const tree = createHastTree("canvas text");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Board", tags: [] }, ...data };
    // typed locally: @quartz-community/types before 1.3 doesn't declare the hook
    const transformer = EncryptedPages(options) as unknown as {
      virtualPageHtmlPlugins(ctx: unknown, content: unknown): unknown[];
    };
    const plugins = transformer.virtualPageHtmlPlugins(createCtx(), content);
    for (const entry of plugins) {
      const attacher = (Array.isArray(entry) ? entry[0] : entry) as () => (
        tree: HastRoot,
        file: VFile,
      ) => void;
      attacher()(tree, vfile);
    }
    const container = tree.children[0] as Element;
    const ciphertext = container.properties?.["data-encrypted"] as string | undefined;
    return { tree, vfile, ciphertext };
  }

  it("encrypts a canvas linked from an encrypted note with that note's password", async () => {
    const { vfile, ciphertext } = await runVirtual(
      { relativePath: "Board.canvas", referencedBy: ["public", "locked"] },
      { iterations: 1000 },
    );
    expect(ciphertext).toBeDefined();
    expect(decrypt(ciphertext!, "hunter2", 1000)).toContain("canvas text");
    expect((vfile.data as Record<string, unknown>).encrypted).toBe(true);
    expect(inheritedPasswords.get(vfile.data)).toBe("hunter2");
  });

  it("inherits the password of a note it was already taken out of", async () => {
    const moved = note("moved", {});
    (moved[1].data as Record<string, unknown>)[PASSWORD_KEY] = "s3cret";
    const tree = createHastTree("canvas text");
    const vfile = new VFile("");
    vfile.data = {
      frontmatter: { title: "Board" },
      relativePath: "Board.canvas",
      referencedBy: ["moved"],
    } as Record<string, unknown>;
    const transformer = EncryptedPages({ iterations: 1000 }) as unknown as {
      virtualPageHtmlPlugins(ctx: unknown, content: unknown): unknown[];
    };
    for (const entry of transformer.virtualPageHtmlPlugins(createCtx(), [moved])) {
      const attacher = (Array.isArray(entry) ? entry[0] : entry) as () => (
        tree: HastRoot,
        file: VFile,
      ) => void;
      attacher()(tree, vfile);
    }
    const container = tree.children[0] as Element;
    expect(decrypt(container.properties?.["data-encrypted"] as string, "s3cret", 1000)).toContain(
      "canvas text",
    );
  });

  it("leaves a canvas linked only from unencrypted pages, or from nothing, alone", async () => {
    for (const referencedBy of [["public"], []]) {
      const { ciphertext, vfile } = await runVirtual({
        relativePath: "Board.canvas",
        referencedBy,
      });
      expect(ciphertext).toBeUndefined();
      expect((vfile.data as Record<string, unknown>).encrypted).toBeUndefined();
    }
  });

  it("a drawing stored as Markdown follows its own frontmatter, like a note", async () => {
    const linked = { relativePath: "Plan.excalidraw.md", referencedBy: ["locked"] };
    expect((await runVirtual(linked)).ciphertext).toBeUndefined();
    const own = await runVirtual(
      { ...linked, frontmatter: { title: "Plan", password: "drawn" } },
      { iterations: 1000 },
    );
    expect(decrypt(own.ciphertext!, "drawn", 1000)).toContain("canvas text");
    expect(inheritedPasswords.has(own.vfile.data)).toBe(false);
  });
});

describe("render-time encryption (encrypted-pages#2, Quartz 5.2 renderTransforms)", () => {
  const render = (
    tree: HastRoot,
    fileData: Record<string, unknown>,
    fill: (r: HastRoot) => void,
  ) => {
    // what Quartz's renderPage does: a copy of the page's tree, before, fill-in, after
    // `renderTransforms` is newer than the types this package's CI may install
    type Transforms = {
      before: ((r: HastRoot, s: string, c: unknown) => void)[];
      after: ((r: HastRoot, s: string, c: unknown) => void)[];
    };
    const plugin = EncryptedPages() as unknown as { renderTransforms(ctx: unknown): Transforms };
    const { before, after } = plugin.renderTransforms(createCtx());
    const root = structuredClone(tree);
    const componentData = { fileData };
    for (const t of before) t(root, "locked", componentData);
    fill(root);
    for (const t of after) t(root, "locked", componentData);
    return root;
  };
  const fillIn = (root: HastRoot) =>
    root.children.push({ type: "element", tagName: "table", properties: {}, children: [] });

  it("encrypts the content as rendered, with what was filled in, under the same password", async () => {
    const tree = createHastTree("Locked intro");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Locked", password: "pw" } };
    await runTransformer(tree, vfile, { iterations: 1000 });

    const root = render(tree, vfile.data, fillIn);
    const container = root.children[0] as Element;
    expect(root.children).toHaveLength(1);
    const plain = decrypt(container.properties?.["data-encrypted"] as string, "pw", 1000);
    expect(plain).toContain("Locked intro");
    expect(plain).toContain("<table>");
    expect(container.properties?.["data-iterations"]).toBe("1000");
  });

  it("everything else keeps seeing the encrypted tree", async () => {
    const tree = createHastTree("Secret text");
    const vfile = new VFile("");
    vfile.data = { frontmatter: { title: "Locked", password: "pw" } };
    await runTransformer(tree, vfile, { iterations: 1000 });
    const { toHtml } = await import("hast-util-to-html");
    expect(toHtml(tree)).not.toContain("Secret text");
    // and each render encrypts afresh (a new IV), never in the clear
    const first = render(tree, vfile.data, fillIn);
    const second = render(tree, vfile.data, fillIn);
    expect(toHtml(first)).not.toContain("Secret text");
    expect((first.children[0] as Element).properties?.["data-encrypted"]).not.toBe(
      (second.children[0] as Element).properties?.["data-encrypted"],
    );
  });

  it("leaves pages without a password, and other pages, alone", async () => {
    const tree = createHastTree("Open page");
    const root = render(tree, {}, fillIn);
    const { toHtml } = await import("hast-util-to-html");
    expect(toHtml(root)).toContain("Open page");
    expect(toHtml(root)).toContain("<table>");
  });
});

describe("missing EncryptedContentIndex emitter", () => {
  const ctxWithEmitters = (names: string[]) =>
    createCtx({
      cfg: { plugins: { emitters: names.map((name) => ({ name })) } } as never,
    });

  it("warns once when unlistWhenEncrypted is on and the build has no EncryptedContentIndex", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      EncryptedPages({ unlistWhenEncrypted: true }).htmlPlugins!(
        ctxWithEmitters(["ContentPage", "EncryptedContentIndex"]),
      );
      EncryptedPages({ unlistWhenEncrypted: false }).htmlPlugins!(ctxWithEmitters(["ContentPage"]));
      expect(warn).not.toHaveBeenCalled();

      EncryptedPages({ unlistWhenEncrypted: true }).htmlPlugins!(ctxWithEmitters(["ContentPage"]));
      EncryptedPages({ unlistWhenEncrypted: true }).htmlPlugins!(ctxWithEmitters(["ContentPage"]));
      expect(warn).toHaveBeenCalledOnce();
      expect(warn.mock.calls[0]![0]).toMatch(/EncryptedContentIndex emitter is not registered/);
    } finally {
      warn.mockRestore();
    }
  });
});
