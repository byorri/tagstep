// Product identity in one place (product.json): the visible name may change, the technical ids (appId, dataFolder,
// exeName) never do, so installations, data and backups keep working after a rename (ADR 0007, 0013).
import product from '../product.json' with { type: 'json' };

export const PRODUCT = product;
export const APP_NAME = product.name;
/** Taken from the copyright notice: the only place the privacy check of the packages lets the name stand. */
export const DEVELOPER = product.copyright.replace(/^© \d+ /, '');
const page = (repository: string) => (repository === 'OFFEN' ? '' : `https://github.com/${repository}`);
/** Page of the release repository; empty while product.json names none ('OFFEN'), then the app shows no link to it. */
export const RELEASES_URL = page(product.release.releaseRepository);
/** Public source code (AGPL-3.0, section 13); empty until that repository exists. */
export const SOURCE_URL = page(product.release.sourceRepository);
