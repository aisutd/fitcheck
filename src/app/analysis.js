import { resolveImageUri } from '../features/collections/photoSource';
import { useLocalSearchParams } from 'expo-router';
import { useFitCheck } from '../fitcheckContext';
import { TaggingAccuracyReportScreen } from '../features/analysis/screens/TaggingAccuracyReportScreen';
import { emptyAccuracyReport } from '../features/analysis/data/emptyAccuracyReport';

export default function AnalysisRoute() {
 const { items = '' } = useLocalSearchParams();
 const { wardrobeState } = useFitCheck();
 const item = wardrobeState.personalItems.find((entry) => String(items).split(',').includes(entry.id) && entry.photoUri);
 return <TaggingAccuracyReportScreen report={emptyAccuracyReport} initialImage={item ? { uri: resolveImageUri(item.photoUri), mimeType: 'image/jpeg', fileName: 'wardrobe.jpg' } : null} />;
}
