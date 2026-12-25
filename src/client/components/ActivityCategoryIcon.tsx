import React from 'react';
import {
  BookOpen,
  Briefcase,
  Clock,
  Code2,
  Compass,
  Cpu,
  FileText,
  FlaskConical,
  FolderKanban,
  GraduationCap,
  Layers,
  PenTool,
  RefreshCw,
  Sparkles,
  Target,
} from 'lucide-react';

interface ActivityCategoryIconProps {
  icon?: string | null;
  color?: string | null;
  className?: string;
}

export const ActivityCategoryIcon: React.FC<ActivityCategoryIconProps> = ({
  icon,
  color,
  className = 'w-3.5 h-3.5',
}) => {
  const style = color ? { color } : undefined;
  switch (icon) {
    case 'book-open':
      return <BookOpen className={className} style={style} />;
    case 'pen-tool':
      return <PenTool className={className} style={style} />;
    case 'folder-kanban':
      return <FolderKanban className={className} style={style} />;
    case 'refresh-cw':
      return <RefreshCw className={className} style={style} />;
    case 'sparkles':
      return <Sparkles className={className} style={style} />;
    case 'code':
      return <Code2 className={className} style={style} />;
    case 'cpu':
      return <Cpu className={className} style={style} />;
    case 'flask-conical':
      return <FlaskConical className={className} style={style} />;
    case 'compass':
      return <Compass className={className} style={style} />;
    case 'layers':
      return <Layers className={className} style={style} />;
    case 'target':
      return <Target className={className} style={style} />;
    case 'briefcase':
      return <Briefcase className={className} style={style} />;
    case 'file-text':
      return <FileText className={className} style={style} />;
    case 'graduation-cap':
      return <GraduationCap className={className} style={style} />;
    default:
      return <Clock className={className} style={style} />;
  }
};
