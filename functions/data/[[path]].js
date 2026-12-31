import { catalogGuard } from '../lib/shop-switches.js';
export const onRequest = context => catalogGuard(context, () => context.env.ASSETS.fetch(context.request));
