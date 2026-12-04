import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import {
  createFormatter,
  createParser,
  createProgram,
  DEFAULT_CONFIG,
  SchemaGenerator,
  UnknownType,
} from 'ts-json-schema-generator'
import { operations } from './operations.js'
import { featureOperations } from './features.js'
import { TABS } from '../electron/shared/contract.js'

type AstNode = Parameters<SchemaGenerator['createSchemaFromNodes']>[0][number]
interface IdentifierNode extends AstNode { readonly text: string }
interface TypeReferenceNode extends AstNode { readonly typeName: AstNode; readonly typeArguments?: readonly AstNode[] }
interface ImportTypeNode extends AstNode { readonly qualifier?: AstNode }
interface ParameterNode { readonly type?: AstNode }
interface FunctionTypeNode extends AstNode { readonly parameters: readonly ParameterNode[]; readonly type: AstNode }
interface MethodSignatureNode extends AstNode { readonly name?: AstNode; readonly parameters: readonly ParameterNode[]; readonly type?: AstNode }
interface PropertySignatureNode extends AstNode { readonly name?: AstNode; readonly type?: AstNode }
interface InterfaceDeclarationNode extends AstNode { readonly name: IdentifierNode; readonly members: readonly AstNode[] }
interface TypeAliasDeclarationNode extends AstNode { readonly name: IdentifierNode }
interface SourceFileNode { readonly fileName: string; readonly statements: readonly AstNode[] }
interface SymbolRecord { readonly flags: number; readonly declarations?: readonly AstNode[] }
interface TypeCheckerLike {
  getSymbolAtLocation(node: AstNode): SymbolRecord | undefined
  getAliasedSymbol(symbol: SymbolRecord): SymbolRecord
}
interface CompilerLike {
  SyntaxKind: { RegularExpressionLiteral: number }
  SymbolFlags: { Alias: number }
  isImportTypeNode(node: AstNode): node is ImportTypeNode
  isInterfaceDeclaration(node: AstNode): node is InterfaceDeclarationNode
  isTypeAliasDeclaration(node: AstNode): node is TypeAliasDeclarationNode
  isEnumDeclaration(node: AstNode): boolean
  isIdentifier(node: AstNode): node is IdentifierNode
  isMethodSignature(node: AstNode): node is MethodSignatureNode
  isPropertySignature(node: AstNode): node is PropertySignatureNode
  isFunctionTypeNode(node: AstNode): node is FunctionTypeNode
  isTypeReferenceNode(node: AstNode): node is TypeReferenceNode
}

// Use the generator's compiler: the workspace compiler may expose only CLI APIs.
const schemaRequire = createRequire(createRequire(import.meta.url).resolve('ts-json-schema-generator'))
const compiler = schemaRequire('typescript') as CompilerLike

const root = resolve(import.meta.dirname, '..')
const contractPath = resolve(root, 'electron/shared/contract.ts')
const featuresPath = resolve(root, 'mcp/features.ts')
const screenshotPath = resolve(root, 'electron/shared/screenshot.ts')

const config = {
  ...DEFAULT_CONFIG,
  path: resolve(root, '{electron/shared/contract,electron/shared/screenshot,mcp/features}.ts'),
  tsconfig: resolve(root, 'tsconfig.json'),
  skipTypeCheck: true,
  expose: 'all' as const,
}
const program = createProgram(config)
const checker = (program as unknown as { getTypeChecker(): TypeCheckerLike }).getTypeChecker()
// Regex values in metric catalogs are implementation details, never JSON output.
// Parsing their enclosing const catalog is necessary to resolve metric ID unions.
// ImportTypeNode (`import('./foo.js').Bar`) is resolved directly through TypeScript's checker.
const parser = createParser(program, config, nodeParser => {
  nodeParser.addNodeParser({
    supportsNode: node => node.kind === compiler.SyntaxKind.RegularExpressionLiteral,
    createType: () => new UnknownType(),
  })
  nodeParser.addNodeParser({
    supportsNode: node => compiler.isImportTypeNode(node),
    createType(node, context, reference) {
      const importNode = node as ImportTypeNode
      const qualifier = importNode.qualifier
      if (!qualifier) return new UnknownType()
      const symbol = checker.getSymbolAtLocation(qualifier)
      const target = symbol && (symbol.flags & compiler.SymbolFlags.Alias)
        ? checker.getAliasedSymbol(symbol)
        : symbol
      const declaration = target?.declarations?.find(
        decl => compiler.isInterfaceDeclaration(decl) || compiler.isTypeAliasDeclaration(decl) || compiler.isEnumDeclaration(decl),
      )
      return declaration ? parser.createType(declaration, context, reference) : new UnknownType()
    },
  })
})
const generator = new SchemaGenerator(program, parser, createFormatter(config), config)

function requireSourceFile(filePath: string): SourceFileNode {
  const sourceFile = (program as unknown as { getSourceFile(path: string): SourceFileNode | undefined }).getSourceFile(filePath)
  if (!sourceFile) throw new Error(`TypeScript program did not load ${filePath}`)
  return sourceFile
}

function findExportedDeclaration(sourceFile: SourceFileNode, name: string): InterfaceDeclarationNode | TypeAliasDeclarationNode {
  for (const statement of sourceFile.statements) {
    if ((compiler.isInterfaceDeclaration(statement) || compiler.isTypeAliasDeclaration(statement)) && statement.name.text === name) {
      return statement
    }
  }
  throw new Error(`Cannot find declaration ${name} in ${sourceFile.fileName}`)
}

interface DesktopApiMethodNodes {
  readonly paramType?: AstNode
  readonly returnType: AstNode
}

function extractDesktopApiMethods(sourceFile: SourceFileNode): Map<string, DesktopApiMethodNodes> {
  const desktopApi = findExportedDeclaration(sourceFile, 'DesktopApi')
  if (!compiler.isInterfaceDeclaration(desktopApi)) throw new Error('DesktopApi must be an interface')
  const methods = new Map<string, DesktopApiMethodNodes>()
  for (const member of desktopApi.members) {
    const memberWithName = member as { name?: AstNode }
    const name = memberWithName.name && compiler.isIdentifier(memberWithName.name) ? memberWithName.name.text : undefined
    if (!name) continue
    let paramType: AstNode | undefined
    let rawReturn: AstNode | undefined
    if (compiler.isMethodSignature(member)) {
      paramType = member.parameters[0]?.type
      rawReturn = member.type
    } else if (compiler.isPropertySignature(member) && member.type && compiler.isFunctionTypeNode(member.type)) {
      paramType = member.type.parameters[0]?.type
      rawReturn = member.type.type
    }
    if (!rawReturn) continue
    const unwrapped = compiler.isTypeReferenceNode(rawReturn)
      && compiler.isIdentifier(rawReturn.typeName)
      && rawReturn.typeName.text === 'Promise'
      && rawReturn.typeArguments?.[0]
      ? rawReturn.typeArguments[0]
      : rawReturn
    methods.set(name, { paramType, returnType: unwrapped })
  }
  return methods
}

function cleanInputSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cleanInputSchema)
  if (!value || typeof value !== 'object') return value
  const object = value as Record<string, unknown>
  const result: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(object)) {
    if (key === '$schema') continue
    if (key === 'properties' && entry && typeof entry === 'object') {
      result[key] = Object.fromEntries(
        Object.entries(entry)
          .filter(([name]) => !['background', 'backgroundOrder'].includes(name))
          .map(([name, field]) => [name, cleanInputSchema(field)]),
      )
    } else {
      result[key] = cleanInputSchema(entry)
    }
  }
  return result
}

// Anonymous definitions are named from source byte offsets, which differ between
// CRLF (Windows) and LF (macOS/Linux) checkouts. Number them by first appearance
// so every platform generates identical schemas.
function stableIds(text: string): string {
  const ids = new Map<string, string>()
  return text.replace(/def-([a-z]+)-\d+(?:-\d+)+/g, (id, kind: string) => {
    if (!ids.has(id)) ids.set(id, `def-${kind}-${ids.size + 1}`)
    return ids.get(id)!
  })
}

function schemaForNode(node: AstNode, label: string): Record<string, unknown> {
  try {
    const schema = generator.createSchemaFromNodes([node]) as Record<string, unknown>
    if (typeof schema.$ref !== 'string' || !schema.definitions) {
      throw new Error(`Expected $ref and definitions for ${label}`)
    }
    return schema
  } catch (error) {
    throw new Error(`${label}: ${(error as Error).message}`)
  }
}

const emptyRequestSchema = {
  $ref: '#/definitions/EmptyRequest',
  definitions: { EmptyRequest: { type: 'object', additionalProperties: { not: {} } } },
}

const contractFile = requireSourceFile(contractPath)
const featuresFile = requireSourceFile(featuresPath)
const screenshotFile = requireSourceFile(screenshotPath)
const desktopApiMethods = extractDesktopApiMethods(contractFile)

const schemas: Record<string, unknown> = {}
for (const key of Object.keys(operations)) {
  let schema: Record<string, unknown>
  if (featureOperations.has(key)) {
    const typeName = `${key[0].toUpperCase()}${key.slice(1)}Request`
    schema = schemaForNode(findExportedDeclaration(featuresFile, typeName), `Input ${key}`)
  } else if (key === 'screenshot') {
    schema = schemaForNode(findExportedDeclaration(screenshotFile, 'ScreenshotRequest'), 'Input screenshot')
    // Derive the page allowlist from navigation so newly implemented pages are
    // exposed automatically, while typo/path inputs still fail validation.
    const request = (schema.definitions as Record<string, { properties: { page: { enum?: string[] } } }>).ScreenshotRequest
    request.properties.page.enum = ['current', 'all', ...TABS.filter((tab) => tab.implemented).map((tab) => tab.id)]
  } else {
    const method = desktopApiMethods.get(key)
    if (!method) throw new Error(`Cannot resolve DesktopApi request for ${key}`)
    schema = method.paramType
      ? schemaForNode(method.paramType, `Input ${key}`)
      : structuredClone(emptyRequestSchema)
  }
  schemas[key] = cleanInputSchema(schema)
}

const inputPath = resolve(root, 'mcp/schemas.json')
const inputContents = stableIds(`${JSON.stringify(schemas, null, 2)}\n`)
if (process.argv.includes('--check')) {
  if (await readFile(inputPath, 'utf8') !== inputContents) {
    throw new Error('MCP schemas are out of date. Run npm run generate:mcp --workspace budget-terminal-desktop.')
  }
} else {
  await writeFile(inputPath, inputContents)
}

const outputs: Record<string, unknown> = {}
for (const key of Object.keys(operations)) {
  if (featureOperations.has(key)) continue
  if (key === 'screenshot') {
    outputs[key] = schemaForNode(findExportedDeclaration(screenshotFile, 'ScreenshotEnvelope'), 'Output screenshot')
    continue
  }
  const method = desktopApiMethods.get(key)
  if (!method) throw new Error(`Cannot resolve DesktopApi output for ${key}`)
  outputs[key] = schemaForNode(method.returnType, `Output ${key}`)
}

const outputPath = resolve(root, 'mcp/output-schemas.json')
const outputContents = stableIds(`${JSON.stringify(outputs, null, 2)}\n`)
if (process.argv.includes('--check')) {
  if (await readFile(outputPath, 'utf8') !== outputContents) {
    throw new Error('MCP output schemas are out of date.')
  }
} else {
  await writeFile(outputPath, outputContents)
}
