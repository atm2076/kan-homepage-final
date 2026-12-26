import assert from 'node:assert/strict';
import { rentalTitlePriceConflict, approximateAreaReview, propertyQualityWarnings } from '../src/propertyQuality.js';
assert.equal(rentalTitlePriceConflict({title:'원룸 월세 2000/20',deposit:'200',rent:'20',trade_type:'월세'}),true);
assert.equal(rentalTitlePriceConflict({title:'투룸 월세 1000/80 관리비포함',deposit:'1000',rent:'70',maintenance_fee:'관리비 10만원 별도'}),false);
assert.equal(rentalTitlePriceConflict({title:'투룸 월세 1000/80',deposit:'1000',rent:'70'}),true);
assert.equal(rentalTitlePriceConflict({title:'구미 원룸 월세',deposit:'100',rent:'20'}),false);
assert.equal(approximateAreaReview({area:'약 30㎡'}),true);
assert.equal(propertyQualityWarnings({area:'약 30㎡',direction:'남향 / 방 기준'}).length,2);
console.log('property quality tests: ok');
