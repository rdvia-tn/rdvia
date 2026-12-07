// Native modules the app imports at module level, mocked for Jest (jest-expo mocks the Expo SDK modules).
import mockAsyncStorage from "@react-native-async-storage/async-storage/jest/async-storage-mock";

jest.mock("@react-native-async-storage/async-storage", () => mockAsyncStorage);
