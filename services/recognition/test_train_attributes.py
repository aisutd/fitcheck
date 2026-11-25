import tempfile
import unittest
from pathlib import Path
from PIL import Image
import train_colors
import train_design
import train_materials


class AttributeTrainingDataTests(unittest.TestCase):
    def test_each_trainer_reads_its_field_and_uses_matching_prompts(self):
        cases = [
            (train_colors, 'color', ['Red', 'Blue'], 'red piece of clothing'),
            (train_design, 'design', ['Solid', 'Striped'], 'clothing with a striped pattern'),
            (train_materials, 'material', ['Cotton', 'Denim'], 'clothing made of cotton'),
        ]
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for index, (trainer, field, labels, prompt) in enumerate(cases):
                image_names = [f'{field}-{number}.png' for number in range(3)]
                for number, name in enumerate(image_names):
                    Image.new('RGB', (8, 8), (index * 40, number * 50, 0)).save(root / name)
                csv_path = root / f'{field}.csv'
                csv_path.write_text(
                    f'image,{field}\n'
                    f'{image_names[0]},{labels[0]}\n'
                    f'{image_names[1]},{labels[1]}\n'
                    f'{image_names[2]},{labels[0]}\n'
                )
                rows = trainer.read_examples(csv_path)
                self.assertEqual([row[field] for row in rows], [labels[0], labels[1], labels[0]])
                trainer.validate_splits(rows[:2], rows[2:])
                self.assertTrue(any(prompt in candidate for candidate in trainer.PROMPTS))

    def test_each_trainer_rejects_unknown_labels(self):
        cases = [
            (train_colors, 'color', 'Ultraviolet'),
            (train_design, 'design', 'Unclassified'),
            (train_materials, 'material', 'Unclassified'),
        ]
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            image = root / 'image.png'
            Image.new('RGB', (8, 8)).save(image)
            for trainer, field, label in cases:
                csv_path = root / f'{field}.csv'
                csv_path.write_text(f'image,{field}\nimage.png,{label}\n')
                with self.subTest(field=field), self.assertRaisesRegex(ValueError, f'unsupported {field}'):
                    trainer.read_examples(csv_path)


if __name__ == '__main__':
    unittest.main()
