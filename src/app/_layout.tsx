import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { LoginScreen } from '@/components/auth/login-screen';
import { FitnessColors } from '@/constants/fitness-theme';
import { AuthProvider, useAuth } from '@/context/auth-context';
import { RecoveryDataProvider } from '@/context/recovery-data-context';
import { SyncProvider } from '@/context/sync-context';

SplashScreen.preventAutoHideAsync();

const FitnessDarkTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: FitnessColors.recoveryGreen,
    background: FitnessColors.background,
    card: FitnessColors.surface,
    text: FitnessColors.textPrimary,
    border: FitnessColors.border,
    notification: FitnessColors.recoveryGreen,
  },
};

function AuthGate() {
  const { session, isLoading, isDemoMode } = useAuth();

  if (isLoading) {
    return (
      <View style={styles.loadingScreen}>
        <ActivityIndicator size="large" color={FitnessColors.recoveryGreen} />
        <Text style={styles.loadingText}>Sitzung wird geprüft…</Text>
      </View>
    );
  }

  if (!session && !isDemoMode) {
    return <LoginScreen />;
  }

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: FitnessColors.background },
      }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen
        name="activity/[id]"
        options={{
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="strength/new"
        options={{
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="strength/[id]"
        options={{
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="strength/exercises"
        options={{
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="strength/templates"
        options={{
          animation: 'slide_from_right',
        }}
      />
    </Stack>
  );
}

export default function RootLayout() {
  useEffect(() => {
    SplashScreen.hideAsync();
  }, []);

  return (
    <ThemeProvider value={FitnessDarkTheme}>
      <AuthProvider>
        <SyncProvider>
          <RecoveryDataProvider>
            <StatusBar style="light" />
            <AuthGate />
          </RecoveryDataProvider>
        </SyncProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  loadingScreen: {
    flex: 1,
    backgroundColor: FitnessColors.background,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  loadingText: {
    fontSize: 13,
    color: FitnessColors.textSecondary,
    fontWeight: '600',
  },
});
