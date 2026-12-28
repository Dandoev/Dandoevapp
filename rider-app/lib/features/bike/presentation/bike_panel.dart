import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../data/bike_models.dart';
import 'bike_3d.dart';
import 'bike_photo.dart';
import 'bike_stage.dart';

/// The bike turning in 3D on the same blue as My bike. A model with no 3D shows its photo from the server.
class BikePanel extends StatelessWidget {
  const BikePanel(this.b, {super.key});
  final BikeStatus b;

  @override
  Widget build(BuildContext context) {
    final height = (MediaQuery.sizeOf(context).width * 0.7).clamp(200.0, 320.0);
    final model = Bike3DModel.of(b.model);
    if (model == null) return BikePhoto(b.photoUrl, height: height);
    const c = AppColors.display;
    return Theme(
      data: Theme.of(context).copyWith(extensions: const [c]), // the bike is lit for a dark background
      child: ClipRRect(
        borderRadius: BorderRadius.circular(AppRadius.hero),
        child: ColoredBox(
          color: c.paper,
          child: DecoratedBox(
            decoration: BoxDecoration(gradient: bikeGlow(0.72)),
            child: BikeShowcase(model, height: height),
          ),
        ),
      ),
    );
  }
}
