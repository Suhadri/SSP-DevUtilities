import { Project, SourceFile, ClassDeclaration, FunctionDeclaration, InterfaceDeclaration, ImportDeclaration } from 'ts-morph';
import { CodeNode, CodeEdge, normalizePath, makeNodeId, makeEdgeId } from '../shared/types.js';
import { relative } from 'path';

export interface FileAnalysis {
  fileNode: CodeNode;
  symbolNodes: CodeNode[];
  edges: CodeEdge[];
}

const DOMAIN_KEYWORDS: Array<[RegExp, string]> = [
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
];

function detectDomain(filePath: string): string {
  const normalised = normalizePath(filePath);
  for (const [pattern, domain] of DOMAIN_KEYWORDS) {
    if (pattern.test(normalised)) {
      return domain;
    }
  }
  return 'Unknown';
}

function generateFileDescription(sourceFile: SourceFile, classes: ClassDeclaration[], functions: FunctionDeclaration[], interfaces: InterfaceDeclaration[]): string {
  const parts: string[] = [];
  if (classes.length > 0) {
    const names = classes.map(c => c.getName() ?? '(anonymous)').join(', ');
    parts.push(`Exports class${classes.length > 1 ? 'es' : ''} ${names}`);
  }
  if (functions.length > 0) {
    const visible = functions.filter(f => f.getName());
    if (visible.length > 0) {
      const names = visible.map(f => f.getName()!).join(', ');
      parts.push(`Exports function${visible.length > 1 ? 's' : ''} ${names}`);
    }
  }
  if (interfaces.length > 0) {
    const names = interfaces.map(i => i.getName()).join(', ');
    parts.push(`Exports interface${interfaces.length > 1 ? 's' : ''} ${names}`);
  }
  if (parts.length === 0) {
    const exportCount = sourceFile.getExportDeclarations().length;
    if (exportCount > 0) {
      parts.push(`Contains ${exportCount} re-export${exportCount > 1 ? 's' : ''}`);
    } else {
      parts.push('Module with side effects or internal logic');
    }
  }
  return parts.join('. ') + '.';
}

function generateSymbolDescription(type: CodeNode['type'], name: string, node: ClassDeclaration | FunctionDeclaration | InterfaceDeclaration): string {
  if (type === 'class' && node instanceof ClassDeclaration) {
    const methodCount = node.getMethods().length;
    const propCount = node.getProperties().length;
    const parts: string[] = [`Class ${name}`];
    if (node.getExtends()) parts.push(`extends ${node.getExtends()!.getText()}`);
    if (propCount > 0) parts.push(`${propCount} propert${propCount > 1 ? 'ies' : 'y'}`);
    if (methodCount > 0) parts.push(`${methodCount} method${methodCount > 1 ? 's' : ''}`);
    return parts.join(', ') + '.';
  }
  if (type === 'function' && node instanceof FunctionDeclaration) {
    const params = node.getParameters();
    const returnType = node.getReturnTypeNode()?.getText();
    const paramStrs = params.map(p => `${p.getName()}${p.getTypeNode() ? ': ' + p.getTypeNode()!.getText() : ''}`);
    let desc = `Function ${name}(${paramStrs.join(', ')})`;
    if (returnType) desc += `: ${returnType}`;
    return desc + '.';
  }
  if (type === 'interface' && node instanceof InterfaceDeclaration) {
    const memberCount = node.getMembers().length;
    const extendsClauses = node.getExtends();
    let desc = `Interface ${name}`;
    if (extendsClauses.length > 0) {
      desc += ` extends ${extendsClauses.map(e => e.getText()).join(', ')}`;
    }
    desc += ` with ${memberCount} member${memberCount > 1 ? 's' : ''}.`;
    return desc;
  }
  return `${type} ${name}.`;
}

function resolveImportTarget(importDecl: ImportDeclaration): string | null {
  try {
    const resolved = importDecl.getModuleSpecifierSourceFile();
    if (resolved) {
      return normalizePath(resolved.getFilePath());
    }
  } catch {
    // Resolution failed, fall through
  }
  return null;
}

export function analyzeFiles(filePaths: string[], rootDir: string): FileAnalysis[] {
  if (filePaths.length === 0) return [];

  const project = new Project({
    skipFileDependencyResolution: true,
    compilerOptions: {
      allowJs: true,
      strictNullChecks: true,
      target: 99,
      module: 99,
      moduleResolution: 100,
    },
  });

  const results: FileAnalysis[] = [];

  for (const filePath of filePaths) {
    try {
      const sourceFile = project.addSourceFileAtPath(filePath);
      const analysis = analyzeSourceFile(sourceFile, rootDir);
      results.push(analysis);
    } catch (err) {
      console.warn(`[analyzer] Failed to parse ${filePath}: ${(err as Error).message}`);
    }
  }

  return results;
}

export function analyzeSourceFile(sourceFile: SourceFile, rootDir: string): FileAnalysis {
  const filePath = normalizePath(sourceFile.getFilePath());
  const relPath = normalizePath(relative(rootDir, filePath));

  const classes = sourceFile.getClasses();
  const functions = sourceFile.getFunctions();
  const interfaces = sourceFile.getInterfaces();
  const imports = sourceFile.getImportDeclarations();


  const fileId = makeNodeId(filePath);

  const fileNode: CodeNode = {
    id: fileId,
    name: relPath,
    type: 'file',
    path: filePath,
    description: generateFileDescription(sourceFile, classes, functions, interfaces),
    domain: detectDomain(filePath),
    lineStart: 1,
    lineEnd: sourceFile.getEndLineNumber(),
  };

  const symbolNodes: CodeNode[] = [];
  const edges: CodeEdge[] = [];

  for (const cls of classes) {
    const name = cls.getName();
    if (!name) continue;
    const symbolId = makeNodeId(filePath, name);
    symbolNodes.push({
      id: symbolId,
      name,
      type: 'class',
      path: filePath,
      description: generateSymbolDescription('class', name, cls),
      domain: detectDomain(filePath),
      lineStart: cls.getStartLineNumber(),
      lineEnd: cls.getEndLineNumber(),
    });
    edges.push({
      id: makeEdgeId('imports', fileId, symbolId),
      source: fileId,
      target: symbolId,
      type: 'imports',
    });

    const extendsExpr = cls.getExtends();
    if (extendsExpr) {
      const extendsId = makeNodeId(filePath, extendsExpr.getText());
      edges.push({
        id: makeEdgeId('extends', symbolId, extendsId),
        source: symbolId,
        target: extendsId,
        type: 'extends',
      });
    }

    for (const implementedInterface of cls.getImplements()) {
      const ifaceId = makeNodeId(filePath, implementedInterface.getText());
      edges.push({
        id: makeEdgeId('extends', symbolId, ifaceId),
        source: symbolId,
        target: ifaceId,
        type: 'extends',
      });
    }
  }

  for (const func of functions) {
    const name = func.getName();
    if (!name) continue;
    const symbolId = makeNodeId(filePath, name);
    symbolNodes.push({
      id: symbolId,
      name,
      type: 'function',
      path: filePath,
      description: generateSymbolDescription('function', name, func),
      domain: detectDomain(filePath),
      lineStart: func.getStartLineNumber(),
      lineEnd: func.getEndLineNumber(),
    });
    edges.push({
      id: makeEdgeId('imports', fileId, symbolId),
      source: fileId,
      target: symbolId,
      type: 'imports',
    });
  }

  for (const iface of interfaces) {
    const name = iface.getName();
    if (!name) continue;
    const symbolId = makeNodeId(filePath, name);
    symbolNodes.push({
      id: symbolId,
      name,
      type: 'interface',
      path: filePath,
      description: generateSymbolDescription('interface', name, iface),
      domain: detectDomain(filePath),
      lineStart: iface.getStartLineNumber(),
      lineEnd: iface.getEndLineNumber(),
    });
    edges.push({
      id: makeEdgeId('imports', fileId, symbolId),
      source: fileId,
      target: symbolId,
      type: 'imports',
    });

    for (const extendsExpr of iface.getExtends()) {
      const targetId = makeNodeId(filePath, extendsExpr.getText());
      edges.push({
        id: makeEdgeId('extends', symbolId, targetId),
        source: symbolId,
        target: targetId,
        type: 'extends',
      });
    }
  }

  for (const importDecl of imports) {
    const targetPath = resolveImportTarget(importDecl);
    if (!targetPath) continue;

    const targetId = makeNodeId(targetPath);
    const edgeId = makeEdgeId('imports', fileId, targetId);

    const exists = edges.some(e => e.id === edgeId);
    if (!exists) {
      edges.push({
        id: edgeId,
        source: fileId,
        target: targetId,
        type: 'imports',
      });
    }
  }

  return { fileNode, symbolNodes, edges };
}
