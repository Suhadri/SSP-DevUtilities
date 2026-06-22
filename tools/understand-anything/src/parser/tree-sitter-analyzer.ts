import { readFileSync, statSync } from 'fs';
import { resolve, relative, dirname } from 'path';
import { fileURLToPath } from 'url';
import { Parser, Node, Language } from 'web-tree-sitter';
import { CodeNode, CodeEdge, normalizePath, makeNodeId, makeEdgeId } from '../shared/types.js';
import type { DomainOverride } from '../server/config.js';

export interface SymbolInfo {
  name: string;
  type: CodeNode['type'];
  lineStart: number;
  lineEnd: number;
  description: string;
}

export interface ImportInfo {
  source: string;
  lineStart: number;
}

export interface CommentInfo {
  text: string;
  lineStart: number;
  lineEnd: number;
}

export interface FileParseResult {
  symbols: SymbolInfo[];
  imports: ImportInfo[];
  comments: CommentInfo[];
}

interface LangConfig {
  name: string;
  wasmPath: string;
  extensions: string[];
  funcTypes: string[];
  classTypes: string[];
  ifaceTypes: string[];
  importTypes: string[];
  commentTypes: string[];
  symbolName: (node: Node) => string | null;
  importSource: (node: Node) => string | null;
  commentText: (node: Node) => string;
}

function tryChild(node: Node, ...types: string[]): Node | null {
  for (let i = 0; i < node.childCount; i++) {
    const c = node.child(i);
    if (c && types.includes(c.type)) return c;
  }
  return null;
}

function childText(node: Node, ...types: string[]): string | null {
  const found = tryChild(node, ...types);
  return found ? found.text : null;
}

function getDocComment(node: Node, comments: CommentInfo[]): string {
  const nodeLine = node.startPosition.row + 1;
  const preceding = comments
    .filter(c => c.lineEnd >= nodeLine - 4 && c.lineEnd < nodeLine)
    .sort((a, b) => b.lineStart - a.lineStart);
  for (const c of preceding) {
    const t = c.text.trim();
    if (t) return t;
  }
  return '';
}

function describeFn(name: string, node: Node): string {
  const params: string[] = [];
  const pNode = tryChild(node, 'parameters', 'formal_parameters');
  if (pNode) {
    for (let i = 0; i < pNode.childCount; i++) {
      const c = pNode.child(i);
      if (c) {
        const t = c.type;
        if (t === 'identifier' || t === 'required_parameter' || t === 'optional_parameter' || t === 'spread_parameter') {
          params.push(c.text);
        }
      }
    }
  }
  return `Function ${name}(${params.join(', ') || '…'}).`;
}

function describeClass(name: string, node: Node): string {
  const body = tryChild(node, 'class_body', 'declaration_list');
  const members: string[] = [];
  if (body) {
    for (const c of body.children) {
      if (c.type.includes('method') || c.type === 'method_definition' || c.type === 'field_definition') {
        const n = childText(c, 'identifier', 'property_identifier');
        if (n) members.push(n);
      }
    }
  }
  const s = members.length > 0 ? ` with ${members.length} member${members.length > 1 ? 's' : ''}` : '';
  return `Class ${name}${s}.`;
}

function describeIface(name: string): string {
  return `Interface ${name}.`;
}

const BUILTIN_DOMAIN_KEYWORDS: Array<[RegExp, string]> = [
  [/auth|login|register|session|token|credential|password/i, 'Authentication'],
  [/billing|payment|invoice|subscription|checkout|pricing|charge|refund/i, 'Billing'],
  [/api|endpoint|route|controller|handler|middleware/i, 'API'],
  [/model|entity|schema|database|db|repository|dao|migration/i, 'Data'],
  [/component|ui|view|page|widget|screen|layout/i, 'UI'],
  [/util|helper|lib|tool|function|common|shared/i, 'Utilities'],
  [/service|usecase|usecase|interactor/i, 'Service'],
  [/config|setting|env|environment|constant/i, 'Configuration'],
  [/test|spec|mock|fixture|e2e|integration/i, 'Testing'],
  [/error|exception|middleware|guard|filter/i, 'Error Handling'],
  [/train|learning|model|sample|bench|infer|predict/i, 'ML'],
  [/prepare|process|tokenizer|encode|decode|transform|loader/i, 'Data Pipeline'],
  [/plugin|extension|adapter|bridge|provider/i, 'Integration'],
  [/cli|command|terminal|console|arg|parse|runner/i, 'CLI'],
];

function detectDomain(filePath: string, domainOverrides: DomainOverride[] = []): string {
  const normalised = normalizePath(filePath);
  const fileName = normalised.split('/').pop() ?? '';

  for (const override of domainOverrides) {
    try {
      const re = new RegExp(override.pattern);
      if (re.test(normalised) || re.test(fileName)) return override.domain;
    } catch {
      console.warn(`[tree-sitter] Invalid domain regex pattern: "${override.pattern}"`);
    }
  }

  for (const [pattern, domain] of BUILTIN_DOMAIN_KEYWORDS) {
    if (pattern.test(normalised) || pattern.test(fileName)) return domain;
  }

  const catchAll = domainOverrides.find(o => o.pattern === '.*');
  if (catchAll) return catchAll.domain;

  return 'Unknown';
}

function stripQuotes(s: string): string {
  if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) return s.slice(1, -1);
  return s;
}

const LANGUAGES: LangConfig[] = [
  {
    name: 'TypeScript',
    wasmPath: 'node_modules/tree-sitter-typescript/tree-sitter-typescript.wasm',
    extensions: ['.ts', '.tsx'],
    funcTypes: ['function_declaration', 'function_expression', 'arrow_function'],
    classTypes: ['class_declaration'],
    ifaceTypes: ['interface_declaration', 'type_alias_declaration'],
    importTypes: ['import_statement'],
    commentTypes: ['comment'],
    symbolName(n) { return childText(n, 'identifier', 'type_identifier'); },
    importSource(n) {
      const s = tryChild(n, 'string', 'string_fragment');
      if (s) return stripQuotes(s.text);
      if (n.type === 'import_statement') {
        const clause = tryChild(n, 'import_require_clause');
        if (clause) {
          const src = tryChild(clause, 'string');
          return src ? stripQuotes(src.text) : null;
        }
      }
      return null;
    },
    commentText(n) { return n.text; },
  },
  {
    name: 'JavaScript',
    wasmPath: 'node_modules/tree-sitter-javascript/tree-sitter-javascript.wasm',
    extensions: ['.js', '.jsx', '.mjs', '.cjs'],
    funcTypes: ['function_declaration', 'function_expression', 'arrow_function', 'method_definition'],
    classTypes: ['class_declaration'],
    ifaceTypes: [],
    importTypes: ['import_statement'],
    commentTypes: ['comment'],
    symbolName(n) { return childText(n, 'identifier', 'property_identifier'); },
    importSource(n) {
      const s = tryChild(n, 'string', 'string_fragment');
      if (s) return stripQuotes(s.text);
      return null;
    },
    commentText(n) { return n.text; },
  },
  {
    name: 'Python',
    wasmPath: 'node_modules/tree-sitter-python/tree-sitter-python.wasm',
    extensions: ['.py'],
    funcTypes: ['function_definition', 'decorated_definition'],
    classTypes: ['class_definition'],
    ifaceTypes: [],
    importTypes: ['import_statement', 'import_from_statement'],
    commentTypes: ['comment'],
    symbolName(n) {
      if (n.type === 'decorated_definition') {
        for (const c of n.children) {
          if (c.type === 'function_definition' || c.type === 'class_definition') return childText(c, 'identifier');
        }
      }
      return childText(n, 'identifier');
    },
    importSource(n) {
      if (n.type === 'import_statement') {
        const names = n.children.filter(c => c.type === 'dotted_name');
        return names.length > 0 && names[0] ? names[0].text : null;
      }
      if (n.type === 'import_from_statement') {
        const name = tryChild(n, 'dotted_name');
        return name ? name.text : null;
      }
      return null;
    },
    commentText(n) { return n.text; },
  },
  {
    name: 'Rust',
    wasmPath: 'node_modules/tree-sitter-rust/tree-sitter-rust.wasm',
    extensions: ['.rs'],
    funcTypes: ['function_item'],
    classTypes: ['struct_item', 'enum_item'],
    ifaceTypes: ['trait_item'],
    importTypes: ['use_declaration'],
    commentTypes: ['line_comment', 'block_comment'],
    symbolName(n) {
      if (n.type === 'impl_item') {
        const typ = tryChild(n, 'type_identifier');
        if (typ) return 'impl ' + typ.text;
        const scoped = tryChild(n, 'scoped_type_identifier');
        if (scoped) return 'impl ' + scoped.text;
        return null;
      }
      return childText(n, 'identifier', 'type_identifier');
    },
    importSource(n) {
      const arg = tryChild(n, 'scoped_identifier', 'identifier');
      return arg ? arg.text : null;
    },
    commentText(n) { return n.text; },
  },
  {
    name: 'Go',
    wasmPath: 'node_modules/tree-sitter-go/tree-sitter-go.wasm',
    extensions: ['.go'],
    funcTypes: ['function_declaration', 'method_declaration'],
    classTypes: ['type_spec'],
    ifaceTypes: ['interface_type'],
    importTypes: ['import_spec'],
    commentTypes: ['comment'],
    symbolName(n) {
      if (n.type === 'type_spec') return childText(n, 'type_identifier');
      return childText(n, 'identifier', 'type_identifier', 'field_identifier');
    },
    importSource(n) {
      const s = tryChild(n, 'interpreted_string_literal');
      return s ? stripQuotes(s.text) : null;
    },
    commentText(n) { return n.text; },
  },
];

function findLang(ext: string): LangConfig | null {
  for (const l of LANGUAGES) {
    if (l.extensions.includes(ext)) return l;
  }
  return null;
}

function resolveImport(src: string, filePath: string): string | null {
  if (!src.startsWith('.')) return null;
  const base = dirname(filePath);
  const resolved = resolve(base, src);
  const exts = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rs', '.go', '/index.ts', '/index.js', '/index.py'];
  for (const ext of exts) {
    const c = resolved.endsWith(ext) ? resolved : resolved + ext;
    try {
      if (statSync(c).isFile()) return normalizePath(c);
    } catch {}
  }
  return null;
}

export class TreeSitterAnalyzer {
  private parsers = new Map<string, Parser>();
  private initialized = false;

  async init(): Promise<void> {
    if (this.initialized) return;
    await Parser.init();
    this.initialized = true;
  }

  private async getParser(lang: LangConfig): Promise<Parser> {
    const existing = this.parsers.get(lang.name);
    if (existing) return existing;

    const __dirname = dirname(fileURLToPath(import.meta.url));
    const projectRoot = resolve(__dirname, '../..');
    const wasmPath = resolve(projectRoot, lang.wasmPath);
    const language = await Language.load(wasmPath);
    const parser = new Parser();
    parser.setLanguage(language);
    this.parsers.set(lang.name, parser);
    return parser;
  }

  async parseFile(filePath: string): Promise<FileParseResult | null> {
    const ext = filePath.slice(filePath.lastIndexOf('.'));
    const langConfig = findLang(ext);
    if (!langConfig) return null;
    const lang: LangConfig = langConfig;

    const source = readFileSync(filePath, 'utf-8');
    if (source.length === 0) return { symbols: [], imports: [], comments: [] };

    const parser = await this.getParser(lang);
    const tree = parser.parse(source);
    if (!tree) return { symbols: [], imports: [], comments: [] };

    const root = tree.rootNode;
    const symbols: SymbolInfo[] = [];
    const imports: ImportInfo[] = [];
    const comments: CommentInfo[] = [];

    function walk(node: Node, depth: number) {
      if (depth > 200) return;

      if (lang.commentTypes.includes(node.type)) {
        comments.push({
          text: lang.commentText(node),
          lineStart: node.startPosition.row + 1,
          lineEnd: node.endPosition.row + 1,
        });
        return;
      }

      if (lang.funcTypes.includes(node.type)) {
        const name = lang.symbolName(node);
        if (name) {
          const doc = getDocComment(node, comments);
          let desc = describeFn(name, node);
          if (doc) desc = doc + ' ' + desc;
          symbols.push({ name, type: 'function', lineStart: node.startPosition.row + 1, lineEnd: node.endPosition.row + 1, description: desc });
        }
        return;
      }

      if (lang.classTypes.includes(node.type)) {
        const name = lang.symbolName(node);
        if (name) {
          const doc = getDocComment(node, comments);
          let desc = describeClass(name, node);
          if (doc) desc = doc + ' ' + desc;
          symbols.push({ name, type: 'class', lineStart: node.startPosition.row + 1, lineEnd: node.endPosition.row + 1, description: desc });
        }
        return;
      }

      if (lang.ifaceTypes.includes(node.type)) {
        const name = lang.symbolName(node);
        if (name) {
          const doc = getDocComment(node, comments);
          let desc = describeIface(name);
          if (doc) desc = doc + ' ' + desc;
          symbols.push({ name, type: 'interface', lineStart: node.startPosition.row + 1, lineEnd: node.endPosition.row + 1, description: desc });
        }
        return;
      }

      if (lang.importTypes.includes(node.type)) {
        const src = lang.importSource(node);
        if (src) imports.push({ source: src, lineStart: node.startPosition.row + 1 });
        return;
      }

      for (const child of node.children) {
        walk(child, depth + 1);
      }
    }

    walk(root, 0);

    return { symbols, imports, comments };
  }

  async analyzeFiles(filePaths: string[], rootDir: string, domainOverrides: DomainOverride[] = []): Promise<{ fileNode: CodeNode; symbolNodes: CodeNode[]; edges: CodeEdge[] }[]> {
    await this.init();
    const results: { fileNode: CodeNode; symbolNodes: CodeNode[]; edges: CodeEdge[] }[] = [];

    for (const filePath of filePaths) {
      try {
        const result = await this.parseFile(filePath);
        if (!result) continue;

        const fileId = makeNodeId(filePath);
        const relPath = normalizePath(relative(rootDir, filePath));
        const maxLine = result.symbols.reduce((m, s) => Math.max(m, s.lineEnd), 1);

        const descParts: string[] = [];
        if (result.symbols.length > 0) {
          descParts.push(`Contains ${result.symbols.map(s => `${s.type} ${s.name}`).join(', ')}`);
        }
        if (descParts.length === 0) descParts.push('Module with internal logic');

        const fileNode: CodeNode = {
          id: fileId,
          name: relPath,
          type: 'file',
          path: filePath,
          description: descParts.join('. ') + '.',
          domain: detectDomain(filePath, domainOverrides),
          lineStart: 1,
          lineEnd: maxLine,
        };

        const symbolNodes: CodeNode[] = [];
        const edges: CodeEdge[] = [];

        for (const sym of result.symbols) {
          const sid = makeNodeId(filePath, sym.name);
          symbolNodes.push({
            id: sid,
            name: sym.name,
            type: sym.type,
            path: filePath,
            description: sym.description,
            domain: detectDomain(filePath, domainOverrides),
            lineStart: sym.lineStart,
            lineEnd: sym.lineEnd,
          });
          edges.push({ id: makeEdgeId('imports', fileId, sid), source: fileId, target: sid, type: 'imports' });
        }

        const seen = new Set<string>();
        for (const imp of result.imports) {
          const target = resolveImport(imp.source, filePath);
          if (!target) continue;
          const tid = makeNodeId(target);
          if (seen.has(tid)) continue;
          seen.add(tid);
          edges.push({ id: makeEdgeId('imports', fileId, tid), source: fileId, target: tid, type: 'imports' });
        }

        results.push({ fileNode, symbolNodes, edges });
      } catch (err) {
        console.warn(`[tree-sitter] Failed to parse ${filePath}: ${(err as Error).message}`);
      }
    }

    return results;
  }
}