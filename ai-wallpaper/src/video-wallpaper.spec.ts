import { usesAmelie } from './video-wallpaper.js';

describe('Amélie session detection', () => {
  test('recognizes the current desktop when systemd retains a previous GNOME session', () => {
    expect(usesAmelie({
      XDG_CURRENT_DESKTOP: 'Amelie:Hyprland',
      XDG_SESSION_DESKTOP: 'gnome'
    })).toBe(true);
  });

  test('recognizes the existing session markers independently', () => {
    expect(usesAmelie({ AMELIE_SESSION: '1' })).toBe(true);
    expect(usesAmelie({ XDG_SESSION_DESKTOP: 'amelie' })).toBe(true);
  });

  test.each(['Hyprland', 'GNOME', 'COSMIC', 'AmelieTest:Hyprland'])(
    'does not select Amélie for %s',
    desktop => expect(usesAmelie({ XDG_CURRENT_DESKTOP: desktop })).toBe(false)
  );
});
