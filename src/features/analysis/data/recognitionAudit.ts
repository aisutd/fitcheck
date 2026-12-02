// Measured on this project's PC on 2026-12-01: FitCheck's clothing recognition on second-hand garments
// it never saw in training (dataset: clothingdatasetsecondhand, Wargön Innovation, CC BY 4.0).
export type AuditRow = { id: string; label: string; overall: number; women: number; men: number; children: number; photos: number };
export const recognitionAudit = {
  testedAt: 'December 1, 2026',
  source: 'Second-hand clothing photos by Wargön Innovation (CC BY 4.0)',
  overall: 86.1,
  women: 83.8,
  men: 89.8,
  children: 91.4,
  rows: [
  {
    "id": "category",
    "label": "Type of clothing",
    "overall": 94.1,
    "women": 93.1,
    "men": 98.2,
    "children": 95.0,
    "photos": 6314
  },
  {
    "id": "color",
    "label": "Color",
    "overall": 88.6,
    "women": 88.0,
    "men": 86.6,
    "children": 93.7,
    "photos": 3668
  },
  {
    "id": "pattern",
    "label": "Pattern",
    "overall": 85.1,
    "women": 84.0,
    "men": 90.2,
    "children": 83.7,
    "photos": 780
  },
  {
    "id": "material",
    "label": "Material",
    "overall": 76.7,
    "women": 69.9,
    "men": 84.0,
    "children": 93.2,
    "photos": 722
  }
] as AuditRow[],
};
