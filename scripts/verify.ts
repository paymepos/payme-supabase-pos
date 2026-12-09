// npm run verify
//
// Reads the PayMe integration status (test platform only) and exits 0 when the Point of Sale
// recipe is done: an approved, a refused, a not charged and a cancelled payment.
// Guide: https://www.paymepos.com/docs/guides/point-of-sale-payments.md#done-when
import { paymeConfig, RECIPE, readRecipe, required } from './lib.ts';

const recipe = await readRecipe(paymeConfig(required('PAYME_TEST_POS_KEY')));

if (!recipe) {
  console.error(`The integration status has no "${RECIPE}" recipe.`);
  process.exit(1);
}
console.log(JSON.stringify(recipe, null, 2));
if (!recipe.done) {
  console.error('\nNot done yet: take an approved (10.00), a declined (10.05), a not charged (10.10) and a cancelled (10.30) payment.');
  process.exit(1);
}
console.log('\nDone: the till handles every outcome of the Point of Sale guide.');
