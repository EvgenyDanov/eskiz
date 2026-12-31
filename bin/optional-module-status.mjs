import {optionalEnabled} from '../lib/optional-modules.mjs'
process.exit(optionalEnabled(process.argv[2])?0:1)
