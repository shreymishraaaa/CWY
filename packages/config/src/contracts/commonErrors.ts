import { z } from 'zod';

export const topicCommonErrorSchema = z.object({
  title: z.string().trim().min(1).max(120),
  misconception: z.string().trim().min(1).max(400),
  howToAvoid: z.string().trim().min(1).max(400),
  attempts: z.number().int().nonnegative(),
  students: z.number().int().nonnegative(),
  questionIds: z.array(z.string().min(1)).max(20),
});
export type TopicCommonError = z.infer<typeof topicCommonErrorSchema>;

export const TOPIC_COMMON_ERRORS_MAX = 5;

export const topicCommonErrorsSchema = z.array(topicCommonErrorSchema).max(TOPIC_COMMON_ERRORS_MAX);

export interface TopicCommonErrorsDTO {
  topicId: string;
  topicName: string;
  errors: TopicCommonError[];
  sampleSize: number;
  studentCount: number;
  refreshedAt: string | null;
}
