"""Fine-tune and validate FashionCLIP for color, design, and material."""
import argparse
from pathlib import Path
import subprocess
import sys


TRAINERS = {
    'color': 'train_colors.py',
    'design': 'train_design.py',
    'material': 'train_materials.py',
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--train', required=True, type=Path)
    parser.add_argument('--validation', required=True, type=Path)
    parser.add_argument('--output', type=Path, default=Path('models'),
                        help='Parent directory for the three checkpoints')
    parser.add_argument('--epochs', type=int, default=3)
    parser.add_argument('--device', choices=['auto', 'cpu', 'mps', 'cuda'], default='auto')
    parser.add_argument('--check-data', action='store_true',
                        help='Validate the CSVs for all three fields without training')
    args = parser.parse_args()

    commands = []
    try:
        for field, script in TRAINERS.items():
            output = args.output / f'{field}-finetuned'
            if not args.check_data and output.exists() and (
                not output.is_dir() or any(output.iterdir())
            ):
                raise ValueError(f'Choose an unused output directory. Already in use: {output}')
            command = [
                sys.executable, str(Path(__file__).with_name(script)),
                '--train', str(args.train), '--validation', str(args.validation),
                '--output', str(output), '--epochs', str(args.epochs),
                '--device', args.device,
            ]
            commands.append((field, command))

        for field, command in commands:
            print(f'Checking {field} data', flush=True)
            subprocess.run([*command, '--check-data'], check=True)
        if not args.check_data:
            for field, command in commands:
                print(f'Training and validating {field}', flush=True)
                subprocess.run(command, check=True)
    except subprocess.CalledProcessError as error:
        parser.exit(error.returncode if error.returncode > 0 else 1,
                    f'{field.capitalize()} run failed. See the trainer output above.\n')
    except (OSError, ValueError) as error:
        parser.exit(1, f'{error}\n')


if __name__ == '__main__':
    main()
