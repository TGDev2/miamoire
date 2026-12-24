import type { PermissionResponse } from 'expo-camera';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { Linking } from 'react-native';

import { Button } from '../design/controls';
import { BigTitle, Lead, Screen, TopBar } from '../design/layout';
import { HeroPlate } from '../design/Plate';

/**
 * The camera is not allowed yet, or was refused. After a second refusal Android
 * answers the request without showing anything: the settings are then the only way.
 */
export function CameraRefused({
  permission,
  purpose,
  onAsk,
  onClose,
  instead,
}: {
  permission: PermissionResponse;
  purpose: string;
  onAsk: () => void;
  onClose: () => void;
  /** What can be done without the camera. */
  instead: { label: string; onPress: () => void };
}) {
  const settingsOnly = !permission.canAskAgain;

  return (
    <>
      <StatusBar style="light" />
      <Screen
        ground="night"
        hero={<HeroPlate ground="night" broken={settingsOnly} />}
        top={<TopBar picto="close" onPress={onClose} onNight />}
        zone={
          <>
            <BigTitle ground="night">{settingsOnly ? "Je n'y vois rien" : "J'ai besoin\nde voir"}</BigTitle>
            <Lead ground="night">
              {settingsOnly ? 'La caméra a été refusée. Vous pouvez la rallumer dans les réglages du téléphone.' : purpose}
            </Lead>
          </>
        }
      >
        {settingsOnly ? (
          <Button label="Ouvrir les réglages" onPress={() => void Linking.openSettings()} />
        ) : (
          <Button label="Autoriser la caméra" onPress={onAsk} />
        )}
        <Button label={instead.label} kind="quiet" onPress={instead.onPress} />
      </Screen>
    </>
  );
}
