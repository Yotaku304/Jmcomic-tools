/**
 * Offline stand-in for `@deepseek-ai/dsh-tools`'s `defineTool`.
 *
 * The host ships `@deepseek-ai/dsh-tools` inside app.asar, so a plugin resolving
 * from its own directory cannot find it and a bare import throws during apply.
 * That failure is swallowed, leaving a plugin that installs but registers no
 * tools. This reimplements the schema compilation the host performs:
 *   - a property-level `required: true` is hoisted into the parent `required`
 *     array and removed from the property; unmarked properties are optional.
 *   - `type: 'json'` is author-only, so it degrades to annotations without a type.
 *   - `properties` and `items` recurse.
 *
 * Runtime argument validation is the part this cannot reproduce, so each tool
 * body coerces its own arguments defensively.
 */

const AUTHOR_ONLY_JSON = 'json'

function compilePropertyMap(map, path) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) {
    throw new Error(`${path} must be an object mapping names to value schemas`)
  }
  const properties = {}
  const required = []
  for (const [key, spec] of Object.entries(map)) {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
      throw new Error(`${path}.${key} must be a value schema object`)
    }
    const { required: mark, ...rest } = spec
    if (mark !== undefined && mark !== true) {
      throw new Error(`${path}.${key}.required may only be true`)
    }
    if (mark === true) required.push(key)
    properties[key] = compileValue(rest, `${path}.${key}`)
  }
  return required.length > 0 ? { properties, required } : { properties }
}

function compileValue(spec, path) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new Error(`${path} must be a value schema object`)
  }
  const out = {}
  for (const [key, value] of Object.entries(spec)) {
    if (key === 'required') continue
    if (key === 'properties') {
      const compiled = compilePropertyMap(value, `${path}.properties`)
      out.properties = compiled.properties
      if (compiled.required) out.required = compiled.required
      continue
    }
    if (key === 'items') {
      out.items = compileValue(value, `${path}.items`)
      continue
    }
    if (key === 'type' && value === AUTHOR_ONLY_JSON) continue
    out[key] = value
  }
  return out
}

export function parametersToJsonSchema(spec) {
  const { properties, required } = compilePropertyMap(spec ?? {}, 'parameters')
  return { type: 'object', properties, ...(required ? { required } : {}) }
}

export function outputSchemaToJsonSchema(spec) {
  return compileValue(spec ?? {}, 'schema')
}

export function defineTool(options) {
  if (!options || typeof options !== 'object') throw new Error('defineTool: options must be an object')
  const { name, description, parameters, output, execute } = options
  if (typeof name !== 'string' || !name) throw new Error('defineTool: name must be a non-empty string')
  if (!output || typeof output !== 'object') throw new Error(`defineTool(${name}): output is required`)
  if (typeof output.render !== 'function') throw new Error(`defineTool(${name}): output.render must be a function`)
  if (typeof execute !== 'function') throw new Error(`defineTool(${name}): execute must be a function`)

  return {
    name,
    description,
    parameters: parametersToJsonSchema(parameters ?? {}),
    output: {
      schema: outputSchemaToJsonSchema(output.schema ?? {}),
      render: output.render,
    },
    async execute(args, exec) {
      return execute(args, exec)
    },
  }
}
