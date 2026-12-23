import './load-env';
import { runManualSde } from './refresh-sde';

// This entry always imports, including when the required tables are unchanged.
runManualSde(['--force', ...process.argv.slice(2)]);
