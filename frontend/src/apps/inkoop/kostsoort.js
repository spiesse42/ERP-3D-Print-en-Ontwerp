// 23-12: soort van een kostregel (zelfde lijst als backend/domein/kostsoort.js)
export const KOSTSOORTEN = [['verzending', 'Verzending'], ['licentie', 'Licentie / abonnement'], ['investering', 'Investering'], ['overige', 'Overige']];
export const kostSoortLabel = s => (KOSTSOORTEN.find(([k]) => k === s) || [null, 'Overige'])[1];
