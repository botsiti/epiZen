import { createContext, useContext } from 'react';
import { defaultTaskColor } from '../lib/categories';

export const CategoryColors = createContext(defaultTaskColor);
export const useTaskColor = () => useContext(CategoryColors);
