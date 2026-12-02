import { AccuracyReport } from '../types/accuracy';

/**
 * Honest initial state. Aggregate accuracy requires predictions matched against
 * human-reviewed ground truth; individual image analyses are not accuracy tests.
 */
export const emptyAccuracyReport: AccuracyReport = {
  modelName: 'No photos checked yet',
  testedAt: null,
  overallAccuracy: null,
  totalPhotos: 0,
  totalFlags: 0,
  lowAccuracyThreshold: 75,
  dimensions: [
    {
      id: 'categories',
      title: 'Clothing categories',
      description: 'How often you said FitCheck got the type of clothing right.',
      metrics: [],
    },
    {
      id: 'patterns',
      title: 'Patterns',
      description: 'How sure FitCheck was about each pattern.',
      metrics: [],
    },
    {
      id: 'skinTones',
      title: 'Skin tones',
      description: 'Recognition accuracy across skin-tone groups in a labeled test set.',
      metrics: [],
    },
    {
      id: 'bodyTypes',
      title: 'Body types',
      description: 'Average AI confidence across broad, image-only body-shape groups.',
      metrics: [],
    },
  ],
};
