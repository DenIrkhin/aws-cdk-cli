// eslint-disable-next-line @typescript-eslint/no-require-imports
const camelCase = require('camelcase');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const config = require('../cli-type-registry.json');

/**
 * Build a set of all known option names for a given option definitions object.
 * Includes the kebab-case name, its camelCase equivalent, all aliases, and negativeAliases.
 *
 * @param optionDefs - Option definitions keyed by their kebab-case CLI names
 *   (as defined in cli-type-registry.json). Each key is converted to camelCase
 *   and both forms are included in the returned set.
 */
function collectKnownOptions(optionDefs: Record<string, any>): Set<string> {
  const known = new Set<string>();
  for (const [name, def] of Object.entries<any>(optionDefs)) {
    known.add(name);
    known.add(kebabToCamel(name));
    if (def.alias) {
      const aliases = Array.isArray(def.alias) ? def.alias : [def.alias];
      for (const a of aliases) {
        known.add(a);
      }
    }
    if (def.negativeAlias) {
      known.add(def.negativeAlias);
    }
  }
  return known;
}

/** Pre-computed set of known global options (static, doesn't depend on argv) */
const globalKnownOptions = collectKnownOptions(config.globalOptions);

/** Reverse mapping from command alias to canonical command name */
const commandAliasMap = new Map<string, string>();
for (const [name, def] of Object.entries<any>(config.commands)) {
  if (def.aliases) {
    for (const alias of def.aliases) {
      commandAliasMap.set(alias, name);
    }
  }
}

/** yargs internal keys that are always present in argv */
const yargsInternals = new Set(['_', '$0', 'help', 'h', 'version']);

/**
 * Detect unrecognized CLI options.
 *
 * Yargs does not enable strict option checking by default, so unknown flags
 * are silently swallowed. This function compares the parsed argv keys against
 * the known global and command options from the CLI type registry and returns
 * any that don't match.
 */
export function findUnknownOptions(argv: any): string[] {
  const command = argv._[0];
  const canonicalCommand = commandAliasMap.get(command) ?? command;

  const commandDef = config.commands[canonicalCommand];
  const commandKnownOptions = commandDef?.options
    ? collectKnownOptions(commandDef.options)
    : new Set<string>();

  const positionalArgRaw = commandDef?.arg?.name;
  const positionalArgs = positionalArgRaw
    ? new Set([positionalArgRaw, positionalArgRaw.toLowerCase()])
    : new Set<string>();

  // yargs also adds a camelCase copy of every dashed option, report the option only once
  const camelCaseCopies = new Set(Object.keys(argv).filter((key) => key.includes('-')).map((key) => camelCase(key)));

  const unknown: string[] = [];
  for (const key of Object.keys(argv)) {
    const isCopy = !key.includes('-') && camelCaseCopies.has(key);
    if (argv[key] === undefined || isCopy) {
      continue;
    }
    if (yargsInternals.has(key) || positionalArgs.has(key)) {
      continue;
    }
    if (globalKnownOptions.has(key) || commandKnownOptions.has(key)) {
      continue;
    }
    // yargs .env('CDK') injects CDK_* environment variables as camelCase argv
    // keys (e.g. CDK_INTEG_ATMOSPHERE_POOL -> integAtmospherePool). These are
    // intentional configuration from the environment, not user typos.
    if (isFromEnvPrefix(key, 'CDK')) {
      continue;
    }

    unknown.push(key);
  }

  return unknown;
}

function kebabToCamel(str: string): string {
  return str.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

/**
 * Checks whether an argv key was injected by yargs' .env(PREFIX) feature.
 * yargs reads every variable that starts with PREFIX, with or without an
 * underscore, and nests at `__`: CDKTF_HOME_DIR becomes tfHomeDir and
 * CDK_TEAM__NAME becomes team.
 */
function isFromEnvPrefix(key: string, prefix: string): boolean {
  return Object.keys(process.env).some((name) =>
    name.startsWith(prefix) && camelCase(name.split('__')[0].slice(prefix.length)) === key);
}
