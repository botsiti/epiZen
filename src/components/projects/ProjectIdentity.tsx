import { categories, type Project } from '../../lib/projects';
import { projectInk } from './projectInk';
import { Symbol } from './Symbol';
import './projectIdentity.css';

export function ProjectMark({ project, size = 18 }: { project: Project; size?: number }) {
  const { category } = project.details;
  return <span className="biz-project-mark" aria-hidden="true" title={categories[category]}
    style={{ color: projectInk(project.id) }}>
    <Symbol name={category} size={size}/>
  </span>;
}
